<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { currentUser } from '../lib/session';
import { langMode, showEn, showZh } from '../lib/i18n';
import RichText from '../components/RichText.vue';
import BilingualText from '../components/BilingualText.vue';
import SayTextButton from '../components/SayTextButton.vue';

interface SubjectDto {
  id: string;
  code: string;
  name_en: string;
  name_zh: string | null;
  qualifications: string[];
  has_tier: boolean;
  grading_scale: string | null;
  site_section: string | null;
}

interface ComboDto {
  qualification: string;
  papers: string[];
  weights: Record<string, number> | null;
}

interface PaperDto {
  paper_type: string;
  tier: string | null;
  duration_min: number | null;
  marks: number | null;
  weight: number | null;
  grading_mode: string;
  sections: Array<{ section_key: string; title_en: string | null; title_zh: string | null; choose_count: number | null; question_count: number | null }>;
}

interface SubjectDetail {
  subject: SubjectDto & { canonical_url: string | null };
  papers: PaperDto[];
  combos: ComboDto[];
  versions: Array<{ id: string; version: string; exam_years: string[] }>;
  prerequisites: Array<{ code: string; name_en: string; name_zh: string | null; kind: string; note_en: string | null; note_zh: string | null }>;
}

interface LoItem {
  id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  tier_scope: string | null;
  status: string;
}

interface UnitItem {
  id: string;
  title_en: string;
  title_zh: string | null;
  los: LoItem[];
}

interface SyllabusPayload {
  subject: SubjectDto;
  versions: Array<{ id: string; version: string; exam_years: string[] }>;
  units: UnitItem[];
}

interface QuestionItem {
  id: string;
  question_type: string;
  stem_en: string;
  stem_zh: string;
  marks_max: number;
  paper_type: string | null;
  tier: string | null;
  status: string;
}

const subjects = ref<SubjectDto[]>([]);
const keyword = ref('');
const selectedCode = ref('');
const detail = ref<SubjectDetail | null>(null);
const syllabus = ref<SyllabusPayload | null>(null);
const activeLo = ref<{ id: string; code: string; title_en: string; title_zh: string | null; content_en: string | null; content_zh: string | null; tier_scope: string | null; status: string } | null>(null);
const loQuestions = ref<QuestionItem[]>([]);
const loading = ref(false);
const error = ref('');
/** 右侧三个卡片：默认折叠 */
const expandedSections = ref<Record<string, boolean>>({});
/** 树型结构：哪些单元展开；默认全部折叠 */
const expandedUnits = ref<Record<string, boolean>>({});
/** 管理员多选删除：已勾选的单元 id */
const selectedUnitIds = ref<Record<string, boolean>>({});
/** 正在加载内容的知识点 id */
const loadingLoId = ref<string | null>(null);

const isAdmin = computed(() => currentUser.value?.role === 'admin');
const toast = ref<{ text: string; kind: 'ok' | 'error' } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | null = null;
function showToast(text: string, kind: 'ok' | 'error' = 'ok'): void {
  toast.value = { text, kind };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.value = null; }, 3200);
}

const filtered = computed(() => {
  const key = keyword.value.trim().toLowerCase();
  if (!key) return subjects.value;
  return subjects.value.filter(
    (item) => item.code.includes(key) || item.name_en.toLowerCase().includes(key) || (item.name_zh ?? '').includes(key),
  );
});

async function loadSubjects(): Promise<void> {
  const data = await api<{ subjects: SubjectDto[] }>('/subjects');
  subjects.value = data.subjects ?? [];
  if (!selectedCode.value && subjects.value.length > 0) await selectSubject(subjects.value[0].code);
}

async function selectSubject(code: string): Promise<void> {
  loading.value = true;
  error.value = '';
  selectedCode.value = code;
  activeLo.value = null;
  loQuestions.value = [];
  expandedSections.value = {};
  expandedUnits.value = {};
  selectedUnitIds.value = {};
  try {
    const [subjectDetail, syllabusData] = await Promise.all([
      api<SubjectDetail>(`/subjects?code=${encodeURIComponent(code)}`),
      api<SyllabusPayload>(`/subjects/${encodeURIComponent(code)}/syllabus`),
    ]);
    detail.value = subjectDetail;
    syllabus.value = syllabusData;
    // 默认全部单元折叠，点单元标题再展开
    expandedUnits.value = {};
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function toggleSection(key: string): void {
  expandedSections.value = { ...expandedSections.value, [key]: !expandedSections.value[key] };
}

function toggleUnit(unitId: string): void {
  expandedUnits.value = { ...expandedUnits.value, [unitId]: !(expandedUnits.value[unitId] ?? false) };
}

/** 管理员删除单元（连同其下知识点），不弹确认框，用 toast 提示 */
const selectedUnitCount = computed(() => Object.values(selectedUnitIds.value).filter(Boolean).length);
const allUnitsSelected = computed(() => {
  const units = syllabus.value?.units ?? [];
  return units.length > 0 && units.every((unit) => selectedUnitIds.value[unit.id]);
});

function toggleUnitSelect(id: string): void {
  if (!isAdmin.value) return;
  selectedUnitIds.value = { ...selectedUnitIds.value, [id]: !selectedUnitIds.value[id] };
}

function toggleUnitSelectAll(): void {
  if (!isAdmin.value) return;
  if (allUnitsSelected.value) {
    selectedUnitIds.value = {};
    return;
  }
  const next: Record<string, boolean> = {};
  for (const unit of syllabus.value?.units ?? []) next[unit.id] = true;
  selectedUnitIds.value = next;
}

async function deleteSelectedUnits(): Promise<void> {
  if (!isAdmin.value) return;
  const ids = Object.entries(selectedUnitIds.value)
    .filter(([, checked]) => checked)
    .map(([id]) => id);
  if (ids.length === 0) return;
  error.value = '';
  let done = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      await api(`/admin/units/${id}`, { method: 'DELETE' });
      done += 1;
    } catch {
      failed += 1;
    }
  }
  selectedUnitIds.value = {};
  try {
    const data = await api<SyllabusPayload>(`/subjects/${encodeURIComponent(selectedCode.value)}/syllabus`);
    syllabus.value = data;
    if (activeLo.value && !data.units.some((unit) => unit.los.some((lo) => lo.id === activeLo.value?.id))) {
      activeLo.value = null;
      loQuestions.value = [];
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '刷新失败';
  }
  if (failed > 0) showToast(`已删除 ${done} 个单元，${failed} 个删除失败。`, 'error');
  else showToast(`已删除 ${done} 个单元。`);
}

/** 点击标题：已打开就收起，未打开就展开并加载内容（显示在标题下方） */
async function openLo(lo: LoItem): Promise<void> {
  if (activeLo.value?.id === lo.id) {
    activeLo.value = null;
    loQuestions.value = [];
    return;
  }
  loadingLoId.value = lo.id;
  error.value = '';
  try {
    const [loData, questionData] = await Promise.all([
      api<{ lo: typeof activeLo.value }>(`/los/${lo.id}`),
      api<{ questions: QuestionItem[] }>(`/los/${lo.id}/questions`),
    ]);
    activeLo.value = loData.lo;
    loQuestions.value = questionData.questions ?? [];
  } catch (e) {
    error.value = e instanceof Error ? e.message : '知识点加载失败';
  } finally {
    loadingLoId.value = null;
  }
}

onMounted(() => {
  void loadSubjects().catch((e: unknown) => (error.value = e instanceof Error ? e.message : '加载失败'));
});
</script>

<template>
  <section class="page two-col">
    <aside class="col-side">
      <h1>科目大纲</h1>
      <input v-model="keyword" class="input" type="search" placeholder="搜索代码或科目名" />
      <ul class="subject-list">
        <li v-for="item in filtered" :key="item.id">
          <button type="button" class="subject-item" :class="{ active: item.code === selectedCode }" @click="selectSubject(item.code)">
            <span class="code">{{ item.code }}</span>
            <span class="names">
              <span v-if="showEn(langMode)">{{ item.name_en }}</span>
              <span v-if="showZh(langMode)" class="muted small">{{ item.name_zh }}</span>
            </span>
            <span v-if="item.has_tier" class="badge tier">有分层</span>
          </button>
        </li>
      </ul>
      <p v-if="filtered.length === 0" class="muted small">没有匹配的科目</p>
    </aside>

    <div class="col-main">
      <p v-if="loading">加载中…</p>
      <p v-if="error" class="badge bad">{{ error }}</p>

      <template v-if="detail && syllabus">
        <div class="card">
          <button type="button" class="card-toggle" :aria-expanded="!!expandedSections.info" @click="toggleSection('info')">
            <span class="caret">{{ expandedSections.info ? '▾' : '▸' }}</span>
            <span class="card-toggle-title">
              {{ detail.subject.code }}
              <span v-if="showEn(langMode)">{{ detail.subject.name_en }}</span>
              <span v-if="showZh(langMode)" class="muted">· {{ detail.subject.name_zh }}</span>
            </span>
          </button>
          <template v-if="expandedSections.info">
            <p class="small muted">
              资格：{{ detail.subject.qualifications.join(' / ') }}
              <span v-if="detail.subject.has_tier">· 分层：Core / Extended</span>
              <span v-else>· 无分层（不出现 Core / Extended）</span>
              <span v-if="detail.subject.grading_scale">· 等级标尺：{{ detail.subject.grading_scale }}</span>
            </p>
            <div class="tag-row">
              <span v-for="combo in detail.combos" :key="combo.qualification + combo.papers.join('+')" class="chip">
                {{ combo.qualification }}：{{ combo.papers.join('+') }}
              </span>
            </div>
            <p v-if="detail.versions.length" class="small muted">
              版本：{{ detail.versions.map((v) => v.version).join(' / ') }}
            </p>
            <div v-if="detail.prerequisites.length" class="prereq">
              <span class="badge warn">先修建议</span>
              <span v-for="pre in detail.prerequisites" :key="pre.code" class="prereq-item">
                建议先修
                <button type="button" class="prereq-link" @click="selectSubject(pre.code)">
                  {{ pre.code }}
                  <span v-if="showEn(langMode)">{{ pre.name_en }}</span>
                </button>
                <span v-if="pre.name_zh" class="muted small">（{{ pre.name_zh }}）</span>
                <span v-if="pre.note_zh" class="muted small">· {{ pre.note_zh }}</span>
                <span v-else-if="pre.note_en" class="muted small">· {{ pre.note_en }}</span>
              </span>
            </div>
          </template>
        </div>

        <div class="card">
          <button type="button" class="card-toggle" :aria-expanded="!!expandedSections.papers" @click="toggleSection('papers')">
            <span class="caret">{{ expandedSections.papers ? '▾' : '▸' }}</span>
            <span class="card-toggle-title">试卷结构</span>
          </button>
          <table v-if="expandedSections.papers" class="table">
            <thead>
              <tr>
                <th>卷</th>
                <th>Tier</th>
                <th>时长</th>
                <th>满分</th>
                <th>判分</th>
                <th>卷内规则</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="paper in detail.papers" :key="paper.paper_type + (paper.tier ?? '')">
                <td>{{ paper.paper_type }}</td>
                <td>{{ paper.tier ?? '—' }}</td>
                <td>{{ paper.duration_min ?? '—' }}</td>
                <td>{{ paper.marks ?? '—' }}</td>
                <td>{{ paper.grading_mode }}</td>
                <td>
                  <span v-if="paper.sections.length === 0" class="muted">整卷必答</span>
                  <span v-for="section in paper.sections" :key="section.section_key" class="chip small">
                    {{ section.section_key }}：{{ section.question_count ?? '?' }} 题中选 {{ section.choose_count ?? '?' }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="card">
          <button type="button" class="card-toggle" :aria-expanded="!!expandedSections.outline" @click="toggleSection('outline')">
            <span class="caret">{{ expandedSections.outline ? '▾' : '▸' }}</span>
            <span class="card-toggle-title">大纲</span>
          </button>
          <div v-if="expandedSections.outline">
            <div v-if="isAdmin && syllabus.units.length > 0" class="btn-row">
              <button type="button" class="btn" @click="toggleUnitSelectAll">
                {{ allUnitsSelected ? '取消全选' : '全选' }}
              </button>
              <button type="button" class="btn ghost danger" :disabled="selectedUnitCount === 0" @click="deleteSelectedUnits">
                删除所选（{{ selectedUnitCount }}）
              </button>
            </div>
            <div class="unit-list">
            <div v-for="unit in syllabus.units" :key="unit.id" class="unit tree-unit">
              <div class="tree-unit-row">
                <input
                  v-if="isAdmin"
                  type="checkbox"
                  class="tree-unit-check"
                  :checked="!!selectedUnitIds[unit.id]"
                  :aria-label="`选择单元 ${unit.title_en}`"
                  @change="toggleUnitSelect(unit.id)"
                />
                <button type="button" class="tree-unit-head" :aria-expanded="expandedUnits[unit.id] ?? false" @click="toggleUnit(unit.id)">
                  <span class="caret">{{ (expandedUnits[unit.id] ?? false) ? '▾' : '▸' }}</span>
                  <span v-if="showEn(langMode)">{{ unit.title_en }}</span>
                  <span v-if="showZh(langMode)" class="muted"> · {{ unit.title_zh }}</span>
                  <span class="muted small">（{{ unit.los.length }}）</span>
                </button>
              </div>
              <div v-if="expandedUnits[unit.id] ?? false" class="tree-children">
                <div v-for="lo in unit.los" :key="lo.id" class="tree-lo">
                  <button type="button" class="lo-item tree-lo-head" :class="{ active: activeLo?.id === lo.id }" :aria-expanded="activeLo?.id === lo.id" @click="openLo(lo)">
                    <span class="caret">{{ loadingLoId === lo.id ? '…' : activeLo?.id === lo.id ? '▾' : '▸' }}</span>
                    <span class="lo-code">{{ lo.code }}</span>
                    <span class="lo-title">
                      <span v-if="showEn(langMode)">{{ lo.title_en }}</span>
                      <span v-if="showZh(langMode)" class="muted"> / {{ lo.title_zh }}</span>
                    </span>
                    <span v-if="lo.status !== 'approved'" class="badge warn">{{ lo.status }}</span>
                  </button>
                  <div v-if="activeLo?.id === lo.id" class="lo-detail tree-lo-body">
                    <div v-if="showEn(langMode)" class="say-row">
                      <SayTextButton v-if="activeLo.content_en" :text="activeLo.content_en" label="朗读整句" />
                      <SayTextButton v-if="activeLo.content_en" :text="activeLo.content_en" label="慢速朗读" :rate="0.8" />
                    </div>
                    <div v-if="showEn(langMode)" class="content-block highlight-zone">
                      <RichText :text="activeLo.content_en" />
                    </div>
                    <div v-if="showZh(langMode)" class="content-block zh highlight-zone">
                      {{ activeLo.content_zh }}
                    </div>
                    <p v-if="!activeLo.content_en && !activeLo.content_zh" class="small muted">该知识点暂无正文。</p>
                    <p class="small muted">点英文里的高亮术语可看释义并发音（mp3 优先，缺失时用 en-GB 朗读）。点「朗读整句」读整段英文。</p>

                    <h3>关联题目（{{ loQuestions.length }}）</h3>
                    <p v-if="loQuestions.length === 0" class="muted small">该知识点暂无已审核题目。</p>
                    <div v-for="question in loQuestions" :key="question.id" class="question-preview highlight-zone">
                      <div class="small muted">
                        {{ question.question_type }} · 满分 {{ question.marks_max }} · {{ question.paper_type ?? '—' }}
                        <span v-if="question.tier"> · {{ question.tier }}</span>
                        <span v-if="question.status !== 'approved'" class="badge warn">{{ question.status }}</span>
                      </div>
                      <BilingualText :en="question.stem_en" :zh="question.stem_zh" />
                    </div>
                  </div>
                </div>
                <p v-if="unit.los.length === 0" class="muted small">该单元暂无知识点（阶段 1 仅骨架）</p>
              </div>
            </div>
            </div>
          </div>
        </div>
      </template>
    </div>
    <div v-if="toast" class="toast" :class="{ error: toast.kind === 'error' }" role="status">{{ toast.text }}</div>
  </section>
</template>

<style scoped>
.card-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  border: none;
  background: none;
  font: inherit;
  font-size: 1.05rem;
  font-weight: 600;
  text-align: left;
  color: inherit;
  cursor: pointer;
  padding: 0;
}

.card-toggle-title {
  display: inline;
}

.tree-unit {
  margin-bottom: 4px;
}

.tree-unit-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tree-unit-check {
  flex: none;
}

.tree-unit-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  width: 100%;
  border: none;
  background: none;
  font: inherit;
  font-weight: 600;
  text-align: left;
  color: inherit;
  cursor: pointer;
  padding: 6px 2px;
}

.tree-children {
  margin-left: 14px;
  padding-left: 10px;
  border-left: 1px dashed var(--border);
}

.tree-lo {
  margin: 2px 0;
}

.tree-lo-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  text-align: left;
  cursor: pointer;
}

.tree-lo-body {
  margin: 4px 0 10px 18px;
}

.caret {
  width: 1em;
  flex: none;
  color: var(--muted, #667);
}

.prereq {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  align-items: center;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--border);
}

.prereq-item {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: baseline;
}

.prereq-link {
  border: none;
  padding: 0;
  background: none;
  font: inherit;
  color: var(--brand);
  text-decoration: underline;
  cursor: pointer;
}
</style>
