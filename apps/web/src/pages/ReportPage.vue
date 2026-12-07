<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '../api';

interface AnswerDetail {
  answer_id: string;
  question_id: string;
  question_type: string;
  grading_mode: string;
  marks_gained: number | null;
  marks_max: number;
  needs_review: boolean;
  stem_en: string;
  stem_zh: string | null;
  options_en: string[] | null;
  options_zh: string[] | null;
  correct_answer: string | null;
  mark_scheme_en: Array<{ point_en: string; point_zh?: string | null; marks?: number | null }>;
  mark_scheme_zh: Array<{ point_en: string; point_zh?: string | null; marks?: number | null }>;
  explanation_en: string | null;
  explanation_zh: string | null;
  examiner_note_en: string | null;
  examiner_note_zh: string | null;
  answer: unknown;
}

interface AsResult {
  id: string;
  attempt_id: string;
  qualification: string;
  marks_gained: number;
  marks_max: number;
  percentage: number;
  grade: string | null;
  band_configured: boolean;
  review_status: string;
  created_at: string;
}

interface ReportData {
  attempt: {
    id: string;
    student_id: string;
    started_at: string;
    submitted_at: string | null;
    time_used_sec: number | null;
    is_overtime: boolean;
    score: number;
    max_score: number;
    review_status: string | null;
    qualification: string | null;
  };
  by_learning_outcome: Array<{
    code: string;
    title_en: string;
    marks_gained: number;
    marks_max: number;
    loss_rate: number | null;
  }>;
  answers: AnswerDetail[];
}

const route = useRoute();
const view = ref<'student' | 'teacher'>((route.query.view as 'student' | 'teacher') === 'teacher' ? 'teacher' : 'student');
const report = ref<ReportData | null>(null);
const error = ref('');
const asResult = ref<AsResult | null>(null);
const resultBusy = ref(false);
const resultError = ref('');

const attemptId = computed(() => String(route.params.id ?? ''));
const timeLabel = computed(() => {
  const seconds = report.value?.attempt.time_used_sec;
  if (seconds === null || seconds === undefined) return '—';
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
});

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatAnswer(detail: AnswerDetail): string {
  const value = detail.answer;
  if (Array.isArray(value)) return value.join(', ');
  if (value === null || value === undefined || value === '') return '（未作答）';
  return String(value);
}

/** AS 独立认证：单次作答签发一次快照，重复点击返回已签发成绩单 */
async function issueAsResult(): Promise<void> {
  resultBusy.value = true;
  resultError.value = '';
  try {
    const payload = await api<{ result: AsResult }>(`/attempts/${attemptId.value}/result`, { method: 'POST' });
    asResult.value = payload.result;
  } catch (e) {
    resultError.value = e instanceof Error ? e.message : '成绩单签发失败';
  } finally {
    resultBusy.value = false;
  }
}

/** 生成自包含 HTML 并在浏览器里打印/另存为 PDF（不占用 Worker CPU） */
function exportPdf(): void {
  if (!report.value) return;
  const teacher = view.value === 'teacher';
  const rows = report.value.answers
    .map((detail, index) => {
      const scheme = (teacher ? detail.mark_scheme_en : [])
        .filter((point) => point?.point_en)
        .map((point) => `<li>${escapeHtml(point.point_en)} <span class="muted">(${point.marks ?? 1})</span></li>`)
        .join('');
      return `<section class="q">
        <div class="meta">第 ${index + 1} 题 · ${escapeHtml(detail.question_type)} · ${escapeHtml(detail.marks_max)} 分${
          teacher ? ` · 得分 ${detail.marks_gained ?? '待评'}` : ''
        }</div>
        <div class="stem">${escapeHtml(detail.stem_en)}<br/><span class="muted">${escapeHtml(detail.stem_zh ?? '')}</span></div>
        <div class="ans">学生答案：${escapeHtml(formatAnswer(detail))}</div>
        ${teacher && detail.correct_answer ? `<div class="ans">正确答案：${escapeHtml(detail.correct_answer)}</div>` : ''}
        ${scheme ? `<div class="ans">Mark scheme：<ul>${scheme}</ul></div>` : ''}
        ${teacher && detail.explanation_en ? `<div class="ans">解析：${escapeHtml(detail.explanation_en)}</div>` : ''}
        ${teacher && detail.explanation_zh ? `<div class="ans muted">解析（中）：${escapeHtml(detail.explanation_zh)}</div>` : ''}
        ${teacher && detail.examiner_note_en ? `<div class="ans">Examiner note：${escapeHtml(detail.examiner_note_en)}</div>` : ''}
        ${teacher && detail.examiner_note_zh ? `<div class="ans muted">考官提示（中）：${escapeHtml(detail.examiner_note_zh)}</div>` : ''}
      </section>`;
    })
    .join('');

  const loRows = report.value.by_learning_outcome
    .map(
      (row) =>
        `<tr><td>${escapeHtml(row.code)} ${escapeHtml(row.title_en)}</td><td>${row.marks_gained} / ${row.marks_max}</td>
         <td>${row.loss_rate === null ? '—' : `${Math.round(row.loss_rate * 100)}%`}</td></tr>`,
    )
    .join('');

  const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8" />
    <title>${escapeHtml(attemptId.value)} · ${teacher ? '教师版' : '学生版'}</title>
    <style>
      body{font-family:"Segoe UI","PingFang SC",sans-serif;color:#111;margin:28px;line-height:1.5}
      h1{font-size:20px;margin:0 0 6px}
      .muted{color:#666}
      .head{display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:14px}
      .q{border-bottom:1px solid #ddd;padding:10px 0;page-break-inside:avoid}
      .meta{font-size:12px;color:#555;margin-bottom:4px}
      .stem{margin:4px 0}
      .ans{font-size:13px;margin:3px 0}
      table{border-collapse:collapse;width:100%;font-size:13px;margin:10px 0}
      th,td{border:1px solid #ccc;padding:5px 8px;text-align:left}
      ul{margin:4px 0 4px 18px;padding:0}
      @media print{body{margin:12mm}}
    </style></head><body>
    <div class="head">
      <div><h1>${escapeHtml(attemptId.value)} · ${teacher ? '教师版（含答案与评分点）' : '学生版（不含答案）'}</h1>
      <div class="muted">提交 ${escapeHtml(report.value.attempt.submitted_at ?? '—')} · 用时 ${escapeHtml(timeLabel.value)}${
        report.value.attempt.is_overtime ? ' · 超时提交' : ''
      }</div></div>
      <div>得分 ${report.value.attempt.score} / ${report.value.attempt.max_score}</div>
    </div>
    ${
      asResult.value
        ? `<div class="muted">AS 成绩单：${asResult.value.marks_gained} / ${asResult.value.marks_max} · ${asResult.value.percentage}% · 等级 ${
            asResult.value.grade ?? '—（未配置分数线）'
          }</div>`
        : ''
    }
    ${loRows ? `<table><thead><tr><th>Learning outcome</th><th>得分/满分</th><th>失分率</th></tr></thead><tbody>${loRows}</tbody></table>` : ''}
    ${rows}
    </body></html>`;

  const win = window.open('', '_blank');
  if (!win) {
    error.value = '浏览器拦截了新窗口，请允许弹窗后重试';
    return;
  }
  win.document.write(html);
  win.document.close();
  win.focus();
  window.setTimeout(() => win.print(), 300);
}

onMounted(async () => {
  try {
    report.value = await api<ReportData>(`/attempts/${attemptId.value}/report`);
    if (report.value.attempt.qualification === 'AS') {
      try {
        const payload = await api<{ result: AsResult }>(`/attempts/${attemptId.value}/result`);
        asResult.value = payload.result;
      } catch {
        asResult.value = null;
      }
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '报告加载失败';
  }
});
</script>

<template>
  <section class="page">
    <h1>报告导出</h1>
    <p class="muted small">
      双版本：学生版不含答案 / mark scheme；教师版含正确答案、逐条得分点与 Examiner note。PDF 由浏览器打印生成，服务端不跑 PDF 库。
    </p>
    <p v-if="error" class="badge bad">{{ error }}</p>

    <div class="btn-row">
      <label class="small">
        版本
        <select v-model="view" class="input inline">
          <option value="student">学生版（无答案）</option>
          <option value="teacher">教师版（含答案）</option>
        </select>
      </label>
      <button class="btn primary" type="button" :disabled="!report" @click="exportPdf">打印 / 另存为 PDF</button>
    </div>

    <div v-if="report" class="card">
      <h2>得分 {{ report.attempt.score }} / {{ report.attempt.max_score }}</h2>
      <p class="small muted">
        用时 {{ timeLabel }}
        <span v-if="report.attempt.is_overtime" class="badge bad">超时提交</span>
        <span v-else class="badge ok">按时提交</span>
      </p>

      <div v-if="report.attempt.qualification === 'AS'" class="draft-item">
        <h3>AS 成绩单</h3>
        <template v-if="asResult">
          <p class="small">
            得分 {{ asResult.marks_gained }} / {{ asResult.marks_max }} · 百分比
            <strong>{{ asResult.percentage }}%</strong>
          </p>
          <p class="small">
            等级：<strong>{{ asResult.grade ?? '—' }}</strong>
            <span v-if="!asResult.band_configured" class="muted">（未配置 AS 分数线，按规则只出百分比）</span>
          </p>
          <p class="small muted">
            签发 {{ asResult.created_at }} ·
            {{ asResult.review_status === 'pending_review' ? '含待复核题目' : '已判分' }}
          </p>
        </template>
        <template v-else>
          <p class="small muted">AS 可独立认证：本份作答可签发成绩单（含未复核题时标记待复核）。</p>
          <button class="btn primary" type="button" :disabled="resultBusy" @click="issueAsResult">
            {{ resultBusy ? '签发中…' : '生成 AS 成绩单' }}
          </button>
        </template>
        <p v-if="resultError" class="badge bad">{{ resultError }}</p>
      </div>
      <div v-if="report.by_learning_outcome.length" class="draft-item">
        <h3>按 LO 报告</h3>
        <div v-for="row in report.by_learning_outcome" :key="row.code" class="small">
          <span class="mono">{{ row.code }}</span> {{ row.title_en }} · {{ row.marks_gained }} / {{ row.marks_max }} ·
          失分率 {{ row.loss_rate === null ? '—' : `${Math.round(row.loss_rate * 100)}%` }}
        </div>
      </div>

      <div v-for="(detail, index) in report.answers" :key="detail.answer_id" class="draft-item">
        <div class="small muted">
          第 {{ index + 1 }} 题 · {{ detail.question_type }} · {{ detail.marks_max }} 分
          <span v-if="view === 'teacher'">· 得分 {{ detail.marks_gained ?? '待评' }}</span>
        </div>
        <p>{{ detail.stem_en }}</p>
        <p v-if="detail.stem_zh" class="small muted">{{ detail.stem_zh }}</p>
        <p class="small">学生答案：{{ formatAnswer(detail) }}</p>
        <template v-if="view === 'teacher'">
          <p v-if="detail.correct_answer" class="small">正确答案：{{ detail.correct_answer }}</p>
          <ul v-if="detail.mark_scheme_en.length" class="plain-list">
            <li v-for="(point, pointIndex) in detail.mark_scheme_en" :key="pointIndex">
              {{ point.point_en }} <span class="muted">({{ point.marks ?? 1 }})</span>
            </li>
          </ul>
          <p v-if="detail.explanation_en" class="small">解析：{{ detail.explanation_en }}</p>
          <p v-if="detail.examiner_note_en" class="small">Examiner note：{{ detail.examiner_note_en }}</p>
        </template>
      </div>
    </div>
  </section>
</template>
