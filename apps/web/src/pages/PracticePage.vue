<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '../api';
import { langMode, showEn, showZh } from '../lib/i18n';
import BilingualText from '../components/BilingualText.vue';

interface SubjectDto {
  id: string;
  code: string;
  name_en: string;
  name_zh: string | null;
  qualifications: string[];
  has_tier: boolean;
}

interface PaperDto {
  paper_type: string;
  tier: string | null;
  duration_min: number | null;
  marks: number | null;
}

interface ComboDto {
  qualification: string;
  papers: string[];
}

interface QuestionItem {
  id: string;
  question_type: string;
  grading_mode: string;
  stem_en: string;
  stem_zh: string;
  options_en: string[] | null;
  options_zh: string[] | null;
  marks_max: number;
  paper_type: string | null;
  tier: string | null;
  status: string;
  source_type: string | null;
}

interface AnswerDetail {
  answer_id: string;
  question_id: string;
  answer: unknown;
  marks_gained: number | null;
  marks_max: number;
  needs_review: boolean;
  correct_answer: string | null;
  mark_scheme_en: Array<{ point_en?: string; point_zh?: string; marks?: number }> | null;
  mark_scheme_zh: Array<{ point_en?: string; point_zh?: string; marks?: number }> | null;
  explanation_en: string | null;
  explanation_zh: string | null;
  question_type: string;
  grading_mode: string;
}

type Step = 'config' | 'answer' | 'result';
const OBJECTIVE = ['single_choice', 'multiple_choice', 'true_false'];

/** 历届真题页复用本页：/past-papers 只显示 source_type=past_paper 的题目 */
const route = useRoute();
const pastPaperOnly = computed(() => route.path === '/past-papers');

const step = ref<Step>('config');
const subjects = ref<SubjectDto[]>([]);
const subjectId = ref('');
const qualification = ref('');
const tier = ref<string | null>(null);
const questions = ref<QuestionItem[]>([]);
const selectedIds = ref<string[]>([]);
const answers = ref<Record<string, string | string[]>>({});
const attemptId = ref('');
const result = ref<{ score: number; max_score: number; answers: AnswerDetail[] } | null>(null);
const busy = ref(false);
const error = ref('');

// 计时模考
const examMode = ref<'topic' | 'paper_sim'>('topic');
const subjectPapers = ref<PaperDto[]>([]);
const combos = ref<ComboDto[]>([]);
const comboIndex = ref(0);
const deadlineAt = ref<string | null>(null);
const remainingSec = ref<number | null>(null);
/** A Level 依赖 AS 成绩：可显式选择一条 carry_forward，留空则用已签发的 AS 成绩单 */
const carryForwardId = ref('');
const carryForwards = ref<Array<{ id: string; subject_id: string; as_series: string | null; marks: number | null; expires_at: string | null }>>([]);
const timeUsedSec = ref<number | null>(null);
const isOvertime = ref(false);
const loReport = ref<Array<{ code: string; title_en: string; marks_gained: number; marks_max: number; loss_rate: number | null }>>([]);
let timer: number | undefined;
let autoSubmitting = false;

const currentSubject = computed(() => subjects.value.find((item) => item.id === subjectId.value) ?? null);
const needTier = computed(() => Boolean(currentSubject.value?.has_tier) && !['AS', 'A2', 'A_LEVEL'].includes(qualification.value));
const chosen = computed(() => questions.value.filter((item) => selectedIds.value.includes(item.id)));
const currentCombo = computed(() => combos.value[comboIndex.value] ?? null);
const remainingLabel = computed(() => {
  if (remainingSec.value === null) return '';
  const minutes = Math.floor(remainingSec.value / 60);
  const seconds = remainingSec.value % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
});

function resetAnswers(): void {
  const map: Record<string, string | string[]> = {};
  for (const question of questions.value) {
    map[question.id] = question.question_type === 'multiple_choice' ? [] : '';
  }
  answers.value = map;
}

async function loadSubjects(): Promise<void> {
  const data = await api<{ subjects: SubjectDto[] }>('/subjects');
  subjects.value = data.subjects ?? [];
}

async function onSubjectChange(): Promise<void> {
  const subject = currentSubject.value;
  qualification.value = subject?.qualifications[0] ?? '';
  tier.value = subject?.has_tier ? 'EXTENDED' : null;
  questions.value = [];
  selectedIds.value = [];
  combos.value = [];
  subjectPapers.value = [];
  comboIndex.value = 0;
  if (!subject) return;
  try {
    const data = await api<{ papers: PaperDto[]; combos: ComboDto[] }>(`/subjects?code=${encodeURIComponent(subject.code)}`);
    subjectPapers.value = data.papers ?? [];
    combos.value = (data.combos ?? []).filter((combo) => combo.qualification === (qualification.value || combo.qualification));
  } catch {
    // 卷组加载失败不阻塞 Topic 练习
  }
}

async function loadQuestions(): Promise<void> {
  if (!subjectId.value || !qualification.value) return;
  busy.value = true;
  error.value = '';
  try {
    const query = new URLSearchParams({ subject_id: subjectId.value, qualification: qualification.value, limit: '200' });
    const data = await api<{ questions: QuestionItem[] }>(`/questions?${query.toString()}`);
    // 学生端/游客只返回 approved；管理员可见 pending 用于自测前审核
    let rows = data.questions ?? [];
    if (pastPaperOnly.value) rows = rows.filter((row) => row.source_type === 'past_paper');
    if (examMode.value === 'paper_sim' && currentCombo.value) {
      const papers = new Set(currentCombo.value.papers);
      rows = rows.filter((row) => row.paper_type && papers.has(row.paper_type));
      if (needTier.value) rows = rows.filter((row) => !row.tier || row.tier === tier.value);
    }
    questions.value = rows;
    selectedIds.value = rows.slice(0, 5).map((item) => item.id);
    resetAnswers();
    if (rows.length === 0) {
      error.value = pastPaperOnly.value
        ? '该科目暂无历届真题（需管理员先导入并审核通过）'
        : examMode.value === 'paper_sim'
          ? '该卷组暂无可用题目（需管理员先审核通过对应试卷的题目）'
          : '该科目暂无可用题目（需管理员先在后台审核通过）';
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '题目加载失败';
  } finally {
    busy.value = false;
  }
}

function toggle(id: string): void {
  selectedIds.value = selectedIds.value.includes(id) ? selectedIds.value.filter((item) => item !== id) : [...selectedIds.value, id];
}

async function startPractice(): Promise<void> {
  if (selectedIds.value.length === 0) {
    error.value = '至少选择 1 道题';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const payload: Record<string, unknown> = {
      subject_id: subjectId.value,
      qualification: qualification.value,
      tier: needTier.value ? tier.value : null,
      exam_type: examMode.value,
      question_ids: selectedIds.value,
    };
    if (examMode.value === 'paper_sim') {
      if (!currentCombo.value) throw new Error('请选择合法卷组');
      payload.papers = currentCombo.value.papers;
    }
    const exam = await api<{ exam: { id: string } }>('/exams', { method: 'POST', json: payload });
    const attemptBody: Record<string, unknown> = { exam_id: exam.exam.id };
    if (qualification.value === 'A_LEVEL' && carryForwardId.value) {
      attemptBody.carry_forward_id = carryForwardId.value;
    }
    const attempt = await api<{
      attempt: { id: string; deadline_at: string | null; duration_min: number | null };
    }>('/attempts', { method: 'POST', json: attemptBody });
    attemptId.value = attempt.attempt.id;
    deadlineAt.value = attempt.attempt.deadline_at;
    timeUsedSec.value = null;
    isOvertime.value = false;
    loReport.value = [];
    autoSubmitting = false;
    resetAnswers();
    startTimer();
    step.value = 'answer';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '开始练习失败';
  } finally {
    busy.value = false;
  }
}

function stopTimer(): void {
  if (timer !== undefined) {
    window.clearInterval(timer);
    timer = undefined;
  }
}

/** 倒计时到点自动提交；服务端会接受提交并标记超时 */
function startTimer(): void {
  stopTimer();
  if (!deadlineAt.value) {
    remainingSec.value = null;
    return;
  }
  const tick = (): void => {
    if (!deadlineAt.value) return;
    const left = Math.max(0, Math.round((new Date(deadlineAt.value).getTime() - Date.now()) / 1000));
    remainingSec.value = left;
    if (left === 0 && !autoSubmitting) {
      autoSubmitting = true;
      stopTimer();
      void submit().catch(() => undefined);
    }
  };
  tick();
  timer = window.setInterval(tick, 1000);
}

function setChoice(question: QuestionItem, value: string, checked: boolean): void {
  if (question.question_type === 'multiple_choice') {
    const list = Array.isArray(answers.value[question.id]) ? [...(answers.value[question.id] as string[])] : [];
    const next = checked ? [...list, value] : list.filter((item) => item !== value);
    answers.value = { ...answers.value, [question.id]: next };
  } else {
    answers.value = { ...answers.value, [question.id]: value };
  }
}

function optionLetter(option: string): string {
  const match = option.match(/^\s*([A-Ha-h])[.\s、,，)]/);
  return match ? match[1].toUpperCase() : option;
}

async function submit(): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    const payload = chosen.value.map((question) => ({
      question_id: question.id,
      answer_json: answers.value[question.id] ?? '',
    }));
    const data = await api<{
      attempt: { score: number; max_score: number; time_used_sec: number | null; is_overtime: boolean };
      answers: AnswerDetail[];
    }>(`/attempts/${attemptId.value}/submit`, { method: 'POST', json: { answers: payload } });
    stopTimer();
    timeUsedSec.value = data.attempt.time_used_sec;
    isOvertime.value = Boolean(data.attempt.is_overtime);
    result.value = { score: data.attempt.score, max_score: data.attempt.max_score, answers: data.answers };
    step.value = 'result';
    await loadLoReport();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提交失败';
  } finally {
    busy.value = false;
  }
}

/** 按 LO 报告（SPEC F3）：得分 / 满分 / 失分率 */
async function loadLoReport(): Promise<void> {
  if (!attemptId.value) return;
  try {
    const data = await api<{
      by_learning_outcome: Array<{ code: string; title_en: string; marks_gained: number; marks_max: number; loss_rate: number | null }>;
    }>(`/attempts/${attemptId.value}/report`);
    loReport.value = data.by_learning_outcome ?? [];
  } catch {
    loReport.value = [];
  }
}

function restart(): void {
  stopTimer();
  remainingSec.value = null;
  deadlineAt.value = null;
  step.value = 'config';
  result.value = null;
  attemptId.value = '';
  resetAnswers();
}

function questionById(id: string): QuestionItem | undefined {
  return questions.value.find((item) => item.id === id);
}

async function autoStartFromDueErrors(): Promise<void> {
  try {
    const errorsData = await api<{
      errors: Array<{ question_id: string; question: { subject_id: string } | null }>;
    }>('/errors?due=today&is_mastered=0');

    const errors = errorsData.errors ?? [];
    if (errors.length === 0) {
      error.value = '今日没有到期错题，先去做几组练习吧！';
      return;
    }

    // 按 subject_id 分组，选最大的一组
    const bySubject = new Map<string, string[]>();
    for (const row of errors) {
      const subjectId = row.question?.subject_id;
      if (!subjectId) continue;
      const list = bySubject.get(subjectId) ?? [];
      list.push(row.question_id);
      bySubject.set(subjectId, list);
    }

    let bestSubjectId = '';
    let bestQuestionIds: string[] = [];
    for (const [sid, ids] of bySubject) {
      if (ids.length > bestQuestionIds.length) {
        bestSubjectId = sid;
        bestQuestionIds = ids;
      }
    }

    if (!bestSubjectId) {
      error.value = '错题无法关联到科目，请先手动练习';
      return;
    }

    // 自动创建 exam → attempt → 进入答题
    const exam = await api<{ exam: { id: string } }>('/exams', {
      method: 'POST',
      json: {
        subject_id: bestSubjectId,
        qualification: 'IGCSE', // default, backend will override from subject
        exam_type: 'topic',
        question_ids: bestQuestionIds,
        title: `错题重练（${bestQuestionIds.length} 道）`,
      },
    });

    const attempt = await api<{
      attempt: { id: string; deadline_at: string | null; duration_min: number | null };
    }>('/attempts', { method: 'POST', json: { exam_id: exam.exam.id } });

    attemptId.value = attempt.attempt.id;
    deadlineAt.value = attempt.attempt.deadline_at;
    timeUsedSec.value = null;
    isOvertime.value = false;
    resetAnswers();
    startTimer();
    step.value = 'answer';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '错题重练启动失败';
  }
}

onMounted(() => {
  void loadSubjects().catch((e: unknown) => (error.value = e instanceof Error ? e.message : '加载失败'));
  void api<{ carry_forward: typeof carryForwards.value }>('/me/carry-forward')
    .then((payload) => {
      carryForwards.value = payload.carry_forward;
    })
    .catch(() => {
      carryForwards.value = [];
    });

  // 一键重练今日错题（从错题本页面跳转过来）
  const dueErrors = new URLSearchParams(window.location.search).get('due_errors');
  if (dueErrors === '1') {
    void autoStartFromDueErrors();
  }
});

onUnmounted(() => stopTimer());
</script>

<template>
  <section class="page">
    <h1>{{ pastPaperOnly ? '历届真题' : '练习题' }}</h1>
    <p v-if="pastPaperOnly" class="muted small">历届真题：选科目并加载题目（只显示标记为「真题」的题目）→ 勾选题目 → 作答 → 客观题即时判分。</p>
    <p v-else class="muted small">Topic 练习：选科目与题目 → 作答 → 客观题即时判分（服务端判分）。计时模考按合法卷组抽题，倒计时到点自动提交并标记超时。</p>
    <p v-if="error" class="badge bad">{{ error }}</p>

    <div v-if="step === 'config'" class="card">
      <div class="form-grid">
        <label>
          练习模式
          <select v-model="examMode" class="input" @change="comboIndex = 0; questions = []; selectedIds = []">
            <option value="topic">Topic 练习</option>
            <option value="paper_sim">计时模考（按合法卷组）</option>
          </select>
        </label>
        <label v-if="examMode === 'paper_sim'">
          合法卷组
          <select v-model.number="comboIndex" class="input">
            <option v-if="combos.length === 0" :value="0" disabled>该资格暂无卷组</option>
            <option v-for="(combo, index) in combos" :key="index" :value="index">
              {{ combo.qualification }} · {{ combo.papers.join(' + ') }}
            </option>
          </select>
        </label>
        <label>
          科目
          <select v-model="subjectId" class="input" @change="onSubjectChange">
            <option value="" disabled>请选择</option>
            <option v-for="subject in subjects" :key="subject.id" :value="subject.id">
              {{ subject.code }} · {{ subject.name_en }}
            </option>
          </select>
        </label>
        <label>
          资格
          <select v-model="qualification" class="input">
            <option v-for="item in currentSubject?.qualifications ?? []" :key="item" :value="item">{{ item }}</option>
          </select>
        </label>
        <label v-if="needTier">
          Tier
          <select v-model="tier" class="input">
            <option value="CORE">Core</option>
            <option value="EXTENDED">Extended</option>
          </select>
        </label>
        <label v-if="qualification === 'A_LEVEL'">
          AS 成绩 / carry_forward
          <select v-model="carryForwardId" class="input">
            <option value="">自动（已签发 AS 成绩单）</option>
            <option v-for="cf in carryForwards" :key="cf.id" :value="cf.id">
              {{ cf.subject_id }} · {{ cf.as_series ?? '未填考季' }} · {{ cf.marks ?? '—' }} 分
            </option>
          </select>
        </label>
        <label>
          &nbsp;
          <button class="btn" type="button" :disabled="busy" @click="loadQuestions">{{ busy ? '加载中…' : '加载题目' }}</button>
        </label>
      </div>

      <div v-if="questions.length > 0" class="question-pick">
        <p class="small muted">已选 {{ selectedIds.length }} / {{ questions.length }} 题（默认前 5 题）</p>
        <label v-for="question in questions" :key="question.id" class="pick-row">
          <input type="checkbox" :checked="selectedIds.includes(question.id)" @change="toggle(question.id)" />
          <span class="small muted">{{ question.question_type }} · {{ question.marks_max }} 分</span>
          <span class="pick-stem">
            <span v-if="showEn(langMode)">{{ question.stem_en }}</span>
            <span v-if="showZh(langMode)" class="muted"> / {{ question.stem_zh }}</span>
          </span>
        </label>
        <button class="btn primary" type="button" :disabled="busy" @click="startPractice">开始练习</button>
      </div>
    </div>

    <div v-if="step === 'answer'" class="card">
      <h2>作答</h2>
      <div v-if="remainingSec !== null" class="btn-row">
        <span class="badge" :class="remainingSec <= 60 ? 'bad' : 'ok'">剩余 {{ remainingLabel }}</span>
        <span class="small muted">到点自动提交；服务端仍接受提交，但会标记超时（不丢答案）</span>
      </div>
      <div v-for="(question, index) in chosen" :key="question.id" class="answer-item highlight-zone">
        <p class="small muted">
          {{ index + 1 }}. {{ question.question_type }} · {{ question.marks_max }} 分 · {{ question.paper_type ?? '—' }}
        </p>
        <BilingualText :en="question.stem_en" :zh="question.stem_zh" />
        <div v-if="question.question_type === 'single_choice' || question.question_type === 'true_false'" class="options">
          <label v-for="(option, optionIndex) in question.question_type === 'true_false' ? ['True', 'False'] : (question.options_en ?? [])" :key="optionIndex" class="option">
            <input
              type="radio"
              :name="question.id"
              :value="question.question_type === 'true_false' ? (optionIndex === 0 ? 'true' : 'false') : optionLetter(option)"
              :checked="answers[question.id] === (question.question_type === 'true_false' ? (optionIndex === 0 ? 'true' : 'false') : optionLetter(option))"
              @change="setChoice(question, question.question_type === 'true_false' ? (optionIndex === 0 ? 'true' : 'false') : optionLetter(option), true)"
            />
            <span>{{ option }}</span>
          </label>
        </div>
        <div v-else-if="question.question_type === 'multiple_choice'" class="options">
          <label v-for="(option, optionIndex) in question.options_en ?? []" :key="optionIndex" class="option">
            <input
              type="checkbox"
              :checked="Array.isArray(answers[question.id]) && (answers[question.id] as string[]).includes(optionLetter(option))"
              @change="setChoice(question, optionLetter(option), ($event.target as HTMLInputElement).checked)"
            />
            <span>{{ option }}</span>
          </label>
        </div>
        <textarea
          v-else
          class="input textarea"
          :value="String(answers[question.id] ?? '')"
          placeholder="写下你的答案（结构化题需人工/复核判分）"
          @input="answers = { ...answers, [question.id]: ($event.target as HTMLTextAreaElement).value }"
        />
      </div>
      <div class="btn-row">
        <button class="btn primary" type="button" :disabled="busy" @click="submit">{{ busy ? '提交中…' : '提交并判分' }}</button>
      </div>
    </div>

    <div v-if="step === 'result' && result" class="card">
      <h2>得分 {{ result.score }} / {{ result.max_score }}</h2>
      <p v-if="timeUsedSec !== null" class="small muted">
        用时 {{ Math.floor(timeUsedSec / 60) }} 分 {{ timeUsedSec % 60 }} 秒
        <span v-if="isOvertime" class="badge bad">超时提交</span>
        <span v-else class="badge ok">按时提交</span>
      </p>
      <div v-if="loReport.length" class="draft-item">
        <h3>按 LO 报告</h3>
        <div v-for="row in loReport" :key="row.code" class="small">
          <span class="mono">{{ row.code }}</span> {{ row.title_en }} ·
          {{ row.marks_gained }} / {{ row.marks_max }} ·
          失分率 {{ row.loss_rate === null ? '—' : `${Math.round(row.loss_rate * 100)}%` }}
        </div>
      </div>
      <div v-for="detail in result.answers" :key="detail.answer_id" class="answer-item">
        <div class="small muted">
          {{ detail.question_type }} ·
          <span v-if="detail.needs_review" class="badge warn">待人工评分</span>
          <span v-else class="badge" :class="detail.marks_gained === detail.marks_max ? 'ok' : 'bad'">
            {{ detail.marks_gained }} / {{ detail.marks_max }}
          </span>
        </div>
        <template v-if="questionById(detail.question_id)">
          <BilingualText :en="questionById(detail.question_id)?.stem_en" :zh="questionById(detail.question_id)?.stem_zh" />
        </template>
        <p v-if="detail.correct_answer" class="small">正确答案：{{ detail.correct_answer }}</p>
        <div v-if="detail.mark_scheme_en?.length" class="small">
          <strong>Mark scheme：</strong>
          <ul class="plain-list">
            <li v-for="(point, index) in detail.mark_scheme_en" :key="index">
              {{ point.point_en }} <span class="muted">({{ point.marks ?? 1 }})</span>
            </li>
          </ul>
        </div>
        <p v-if="showEn(langMode) && detail.explanation_en" class="small">解析：{{ detail.explanation_en }}</p>
        <p v-if="showZh(langMode) && detail.explanation_zh" class="small muted">解析：{{ detail.explanation_zh }}</p>
      </div>
      <div class="btn-row">
        <button class="btn" type="button" @click="restart">再练一组</button>
        <router-link class="btn ghost" :to="`/reports/${attemptId}?view=student`" target="_blank">导出学生版 PDF</router-link>
        <router-link class="btn ghost" :to="`/reports/${attemptId}?view=teacher`" target="_blank">导出教师版 PDF</router-link>
      </div>
    </div>
  </section>
</template>
