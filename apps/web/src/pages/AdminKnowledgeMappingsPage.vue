<template>
  <section class="km-page" :class="{ embedded }">
    <header class="km-head">
      <div>
        <h1 v-if="!embedded">知识点映射校对</h1>
        <p class="km-muted">剑桥知识点与国内知识点来源的对应关系。新录入的映射默认待校对，只有「已通过」的映射才会被学生端读取。</p>
      </div>
      <RouterLink v-if="!embedded" class="km-btn ghost" to="/admin">← 返回管理后台</RouterLink>
    </header>

    <p v-if="notice" class="km-toast" :class="notice.kind">{{ notice.text }}</p>

    <div class="km-tabs" role="tablist" aria-label="知识点映射校对 面板">
      <button
        v-for="t in tabs"
        :key="t.value"
        type="button"
        role="tab"
        :aria-selected="kmTab === t.value"
        :class="['km-tab', { active: kmTab === t.value }]"
        @click="kmTab = t.value"
      >
        {{ t.label }}
        <span v-if="t.count !== undefined" class="km-tab-count">{{ t.count }}</span>
      </button>
    </div>

    <!-- 校对：节点、来源、映射 -->
    <div v-if="kmTab === 'review'" class="km-layout">
      <aside class="km-panel km-nodes-panel">
        <div class="km-panel-head">
          <h2>知识点节点 <span class="km-badge">{{ nodes.length }}</span></h2>
          <input v-model="nodeSearch" class="km-input km-full" placeholder="搜索编号或标题" @keyup.enter="loadNodes" />
        </div>
        <div v-if="nodes.length" class="km-node-list">
          <button
            v-for="node in nodes"
            :key="node.id"
            type="button"
            class="km-node-item"
            :class="{ active: filterNodeId === node.id }"
            @click="filterNodeId = filterNodeId === node.id ? '' : node.id; loadMappings()"
          >
            <span class="km-code">{{ node.code }}</span>
            <span class="km-node-title">{{ node.title_zh || node.title_en }}</span>
            <span v-if="node.pending_count" class="km-pill pending">{{ node.pending_count }}</span>
            <span v-if="node.approved_count" class="km-pill approved">{{ node.approved_count }}</span>
          </button>
        </div>
        <p v-else class="km-empty">
          暂无节点。点「同步节点」把已通过的剑桥知识点导入。
        </p>
      </aside>

      <section class="km-panel km-main">
        <!-- 操作栏：科目 + 同步 + 刷新 -->
        <div class="km-toolbar">
          <label class="km-field km-field-inline">
            <span>科目</span>
            <select v-model="subjectCode" class="km-input" @change="onSubjectChange">
              <option value="">全部科目</option>
              <option v-for="s in subjects" :key="s.code" :value="s.code">{{ s.code }} · {{ s.name_zh || s.name_en }}</option>
            </select>
          </label>
          <button type="button" class="km-btn" :disabled="busy" @click="syncNodes">从剑桥知识点同步节点</button>
          <button type="button" class="km-btn ghost" :disabled="busy" @click="reloadAll">刷新</button>
          <span class="km-stats">
            待校对 <b>{{ stats.pending }}</b> ·
            已通过 <b>{{ stats.approved }}</b> ·
            已驳回 <b>{{ stats.rejected }}</b>
          </span>
        </div>

        <!-- 来源 -->
        <div class="km-section">
          <button
            type="button"
            class="km-section-head"
            :aria-expanded="sourceOpen"
            @click="sourceOpen = !sourceOpen"
          >
            <span>来源登记 <span class="km-badge">{{ sources.length }}</span></span>
            <span class="km-chevron">{{ sourceOpen ? '▾' : '▸' }}</span>
          </button>
          <div v-if="sourceOpen" class="km-section-body">
            <div class="km-form-grid">
              <input v-model="sourceForm.name" class="km-input" placeholder="来源名称，如：人教版数学七年级上册" />
              <select v-model="sourceForm.source_type" class="km-input">
                <option value="textbook">教材</option>
                <option value="platform">平台</option>
                <option value="taxonomy">课标分类</option>
                <option value="other">其他</option>
              </select>
              <input v-model="sourceForm.base_url" class="km-input" placeholder="来源主页链接（可选）" />
              <input v-model="sourceForm.license_note" class="km-input" placeholder="版权说明（可选）" />
              <button type="button" class="km-btn" :disabled="busy" @click="createSource">新增来源</button>
            </div>
            <div v-if="sources.length" class="km-source-list">
              <div v-for="src in sources" :key="src.id" class="km-source-item">
                <span class="km-tag">{{ sourceTypeLabel(src.source_type) }}</span>
                <b>{{ src.name }}</b>
                <span v-if="src.base_url" class="km-muted">{{ src.base_url }}</span>
                <span v-if="src.license_note" class="km-muted">· {{ src.license_note }}</span>
                <button class="km-link danger" type="button" :disabled="busy" @click="removeSource(src)">删除</button>
              </div>
            </div>
            <p v-else class="km-empty">还没有来源。先登记教材或平台，再给知识点添加映射。</p>
          </div>
        </div>

        <!-- 新增映射 -->
        <div class="km-section">
          <button
            type="button"
            class="km-section-head"
            :aria-expanded="addOpen"
            @click="addOpen = !addOpen"
          >
            <span>新增映射</span>
            <span class="km-chevron">{{ addOpen ? '▾' : '▸' }}</span>
          </button>
          <div v-if="addOpen" class="km-section-body">
            <div class="km-form-grid">
              <select v-model="mappingForm.node_id" class="km-input">
                <option value="">选择知识点节点</option>
                <option v-for="node in nodes" :key="node.id" :value="node.id">{{ node.code }} · {{ node.title_zh || node.title_en }}</option>
              </select>
              <select v-model="mappingForm.source_id" class="km-input">
                <option value="">选择来源</option>
                <option v-for="src in sources" :key="src.id" :value="src.id">{{ src.name }}</option>
              </select>
              <input v-model="mappingForm.source_locator" class="km-input" placeholder="来源内位置，如 第3章第2节" />
              <input v-model="mappingForm.source_title" class="km-input" placeholder="来源条目标题（可选）" />
              <input v-model="mappingForm.source_url" class="km-input" placeholder="来源链接（可选）" />
              <select v-model="mappingForm.match_type" class="km-input">
                <option value="exact">等同 (exact)</option>
                <option value="partial">部分对应 (partial)</option>
                <option value="extension">拓展 (extension)</option>
              </select>
              <label class="km-field km-field-inline">
                <span>把握 0–100</span>
                <input v-model.number="mappingForm.confidence" class="km-input" type="number" min="0" max="100" />
              </label>
              <input v-model="mappingForm.note" class="km-input" placeholder="备注（可选）" />
              <button type="button" class="km-btn" :disabled="busy" @click="createMapping">添加（待校对）</button>
            </div>
          </div>
        </div>

        <!-- 映射表 -->
        <div class="km-section">
          <div class="km-section-head">
            <h2>映射表</h2>
            <div class="km-tabs-inline" role="tablist" aria-label="映射状态">
              <button
                v-for="tab in statusTabs"
                :key="tab.value"
                type="button"
                role="tab"
                :aria-selected="statusFilter === tab.value"
                :class="['km-tab', { active: statusFilter === tab.value }]"
                @click="switchStatusTab(tab.value)"
              >
                {{ tab.label }}
              </button>
            </div>
          </div>

          <div class="km-section-body">
            <div class="km-toolbar">
              <input v-model="mappingSearch" class="km-input" placeholder="搜索编号 / 来源 / 备注" @keyup.enter="loadMappings" />
              <button type="button" class="km-btn ghost" :disabled="busy" @click="loadMappings">搜索</button>
              <span class="km-muted">
                <label class="km-check"><input type="checkbox" :checked="allSelected" @change="toggleAll" /> 全选本页</label>
                <span class="km-muted">已选 {{ selectedIds.length }} 条</span>
              </span>
              <button type="button" class="km-btn ok" :disabled="busy || !selectedIds.length" @click="bulkReview('approved')">批量通过</button>
              <button type="button" class="km-btn danger" :disabled="busy || !selectedIds.length" @click="bulkReview('rejected')">批量驳回</button>
            </div>

            <p v-if="!mappings.length" class="km-empty">暂无映射记录。</p>
            <div v-else class="km-table-wrap">
              <table class="km-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>知识点</th>
                    <th>来源与位置</th>
                    <th>对应</th>
                    <th>把握</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-for="m in mappings" :key="m.id">
                    <tr :class="{ editing: editingId === m.id }">
                      <td>
                        <input type="checkbox" :checked="!!selected[m.id]" @change="selected[m.id] = !selected[m.id]" />
                      </td>
                      <td>
                        <div class="km-code">{{ m.node_code }}</div>
                        <div>{{ m.node_title_zh || m.node_title_en }}</div>
                      </td>
                      <td>
                        <div><span class="km-tag">{{ m.source_name }}</span> {{ m.source_locator }}</div>
                        <div v-if="m.source_title" class="km-muted">{{ m.source_title }}</div>
                        <a v-if="m.source_url" :href="m.source_url" target="_blank" rel="noopener noreferrer" class="km-muted">打开来源链接</a>
                        <div v-if="m.note" class="km-muted">备注：{{ m.note }}</div>
                      </td>
                      <td>{{ matchTypeLabel(m.match_type) }}</td>
                      <td>{{ m.confidence }}</td>
                      <td>
                        <span class="km-status" :class="m.status">{{ statusLabel(m.status) }}</span>
                        <div v-if="m.reviewed_at" class="km-muted km-small">{{ m.reviewed_at.slice(0, 16) }}</div>
                      </td>
                      <td class="km-actions">
                        <button v-if="m.status !== 'approved'" class="km-link ok" type="button" :disabled="busy" @click="reviewOne(m.id, 'approved')">通过</button>
                        <button v-if="m.status !== 'rejected'" class="km-link danger" type="button" :disabled="busy" @click="reviewOne(m.id, 'rejected')">驳回</button>
                        <button v-if="m.status !== 'pending'" class="km-link" type="button" :disabled="busy" @click="reviewOne(m.id, 'pending')">退回</button>
                        <button class="km-link" type="button" @click="startEdit(m)">编辑</button>
                        <button class="km-link danger" type="button" :disabled="busy" @click="removeMapping(m)">删除</button>
                      </td>
                    </tr>
                    <tr v-if="editingId === m.id" class="km-edit-row">
                      <td colspan="7">
                        <div class="km-form-grid">
                          <input v-model="editForm.source_locator" class="km-input" placeholder="来源内位置" />
                          <input v-model="editForm.source_title" class="km-input" placeholder="来源条目标题" />
                          <input v-model="editForm.source_url" class="km-input" placeholder="来源链接" />
                          <select v-model="editForm.match_type" class="km-input">
                            <option value="exact">等同 (exact)</option>
                            <option value="partial">部分对应 (partial)</option>
                            <option value="extension">拓展 (extension)</option>
                          </select>
                          <input v-model.number="editForm.confidence" class="km-input" type="number" min="0" max="100" placeholder="把握 0-100" />
                          <input v-model="editForm.note" class="km-input" placeholder="备注" />
                        </div>
                        <div class="km-row">
                          <button class="km-btn ok" type="button" :disabled="busy" @click="saveEdit(m.id)">保存</button>
                          <button class="km-btn ghost" type="button" @click="editingId = ''">取消</button>
                        </div>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- 使用说明 -->
    <div v-else class="km-panel km-guide">
      <h2>使用说明</h2>
      <p class="km-muted">
        这个页面用来建立「剑桥知识点」与「国内知识点来源」的对应关系。新录入的映射默认是待校对，只有已通过的映射会被学生端读取。
      </p>
      <ol class="km-guide-list">
        <li><b>选择科目</b>：在「校对」页面的操作栏选择科目；选「全部科目」可以一次看所有科目。</li>
        <li><b>同步知识点节点</b>：点「从剑桥知识点同步节点」，把该科目已通过的剑桥知识点导入为节点。已存在的不会重复添加。</li>
        <li><b>登记来源</b>：展开「来源登记」，填写来源名称（如人教版数学七年级上册、国家中小学智慧教育平台），选择来源类型，可填主页链接和版权说明，再点「新增来源」。删除来源会同时删除它下面的所有映射。</li>
        <li><b>添加映射</b>：展开「新增映射」，选择知识点节点和来源，填写来源内位置（如第3章第2节）、来源条目标题、来源链接、对应类型、把握（0–100）和备注，点「添加（待校对）」。</li>
        <li><b>校对映射</b>：在「映射表」的状态标签之间切换（待校对 / 已通过 / 已驳回 / 全部），对单条记录点「通过」「驳回」「退回」或「编辑」「删除」。也可以勾选多条后点「批量通过」或「批量驳回」。</li>
        <li><b>按节点查看</b>：左侧「知识点节点」列出每个节点及其待校对、已通过数量，点节点可只看该节点的映射。</li>
      </ol>
      <p class="km-muted">提示：「全部科目」下登记来源时不会绑定科目；如需按科目区分，请先在上方选择具体科目再登记。</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../api';

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });

interface SubjectItem {
  code: string;
  name_en: string;
  name_zh?: string | null;
}
interface NodeItem {
  id: string;
  subject_id: string;
  code: string;
  title_en: string;
  title_zh: string | null;
  pending_count: number;
  approved_count: number;
  rejected_count: number;
}
interface SourceItem {
  id: string;
  subject_id: string | null;
  name: string;
  source_type: string;
  base_url: string | null;
  license_note: string | null;
}
interface MappingItem {
  id: string;
  node_id: string;
  source_id: string;
  node_code: string;
  node_title_en: string;
  node_title_zh: string | null;
  source_name: string;
  source_locator: string;
  source_title: string | null;
  source_url: string | null;
  match_type: 'exact' | 'partial' | 'extension';
  confidence: number;
  status: 'pending' | 'approved' | 'rejected';
  note: string | null;
  reviewed_at: string | null;
}

type KmTab = 'review' | 'guide';

const subjects = ref<SubjectItem[]>([]);
const subjectCode = ref('');
const nodes = ref<NodeItem[]>([]);
const sources = ref<SourceItem[]>([]);
const mappings = ref<MappingItem[]>([]);
const stats = ref({ pending: 0, approved: 0, rejected: 0 });
const busy = ref(false);
const notice = ref<{ text: string; kind: 'ok' | 'error' } | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

const kmTab = ref<KmTab>('review');
const nodeSearch = ref('');
const mappingSearch = ref('');
const filterNodeId = ref('');
const statusFilter = ref<'' | 'pending' | 'approved' | 'rejected'>('pending');
const selected = reactive<Record<string, boolean>>({});
const editingId = ref('');
const sourceOpen = ref(true);
const addOpen = ref(true);

const tabs: Array<{ value: KmTab; label: string; count?: number }> = [
  { value: 'review', label: '校对' },
  { value: 'guide', label: '使用说明' },
];

const statusTabs: Array<{ value: '' | 'pending' | 'approved' | 'rejected'; label: string }> = [
  { value: 'pending', label: '待校对' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已驳回' },
  { value: '', label: '全部' },
];

const sourceForm = ref({ name: '', source_type: 'textbook', base_url: '', license_note: '' });
const mappingForm = ref({
  node_id: '',
  source_id: '',
  source_locator: '',
  source_title: '',
  source_url: '',
  match_type: 'partial' as MappingItem['match_type'],
  confidence: 60,
  note: '',
});
const editForm = ref({
  source_locator: '',
  source_title: '',
  source_url: '',
  match_type: 'partial' as MappingItem['match_type'],
  confidence: 0,
  note: '',
});

const selectedIds = computed(() => Object.entries(selected).filter(([, v]) => v).map(([k]) => k));
const allSelected = computed(() => mappings.value.length > 0 && mappings.value.every((m) => selected[m.id]));

// 切换到使用说明后关掉展开的编辑，避免留下孤立表单
watch(kmTab, (v) => {
  if (v !== 'review') editingId.value = '';
});

function switchStatusTab(value: '' | 'pending' | 'approved' | 'rejected'): void {
  statusFilter.value = value;
  for (const key of Object.keys(selected)) delete selected[key];
  void loadMappings();
}

function toggleAll(): void {
  const next = !allSelected.value;
  for (const m of mappings.value) selected[m.id] = next;
}

function showNotice(text: string, kind: 'ok' | 'error' = 'ok'): void {
  notice.value = { text, kind };
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = null; }, 3500);
}

function sourceTypeLabel(value: string): string {
  return { textbook: '教材', platform: '平台', taxonomy: '课标分类', other: '其他' }[value] ?? value;
}
function matchTypeLabel(value: string): string {
  return { exact: '等同', partial: '部分', extension: '拓展' }[value] ?? value;
}
function statusLabel(value: string): string {
  return { pending: '待校对', approved: '已通过', rejected: '已驳回' }[value] ?? value;
}

async function run(action: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await action();
  } catch (e) {
    showNotice(e instanceof Error ? e.message : '操作失败', 'error');
  } finally {
    busy.value = false;
  }
}

async function loadSubjects(): Promise<void> {
  const data = await api<{ subjects?: SubjectItem[] } | SubjectItem[]>('/subjects?limit=200');
  subjects.value = Array.isArray(data) ? data : (data.subjects ?? []);
}

async function loadNodes(): Promise<void> {
  const params = new URLSearchParams();
  if (subjectCode.value) params.set('subject_code', subjectCode.value);
  if (nodeSearch.value.trim()) params.set('q', nodeSearch.value.trim());
  const data = await api<{ nodes: NodeItem[] }>(`/admin/knowledge/nodes?${params.toString()}`);
  nodes.value = data.nodes ?? [];
}

async function loadSources(): Promise<void> {
  const params = new URLSearchParams();
  if (subjectCode.value) params.set('subject_code', subjectCode.value);
  const data = await api<{ sources: SourceItem[] }>(`/admin/knowledge/sources?${params.toString()}`);
  sources.value = data.sources ?? [];
}

async function loadMappings(): Promise<void> {
  const params = new URLSearchParams();
  if (subjectCode.value) params.set('subject_code', subjectCode.value);
  if (filterNodeId.value) params.set('node_id', filterNodeId.value);
  if (statusFilter.value) params.set('status', statusFilter.value);
  if (mappingSearch.value.trim()) params.set('q', mappingSearch.value.trim());
  params.set('limit', '300');
  const data = await api<{ mappings: MappingItem[]; stats: { pending: number; approved: number; rejected: number } }>(
    `/admin/knowledge/mappings?${params.toString()}`,
  );
  mappings.value = data.mappings ?? [];
  stats.value = data.stats ?? { pending: 0, approved: 0, rejected: 0 };
  for (const key of Object.keys(selected)) delete selected[key];
}

async function reloadAll(): Promise<void> {
  await run(async () => {
    await Promise.all([loadNodes(), loadSources(), loadMappings()]);
  });
}

async function onSubjectChange(): Promise<void> {
  filterNodeId.value = '';
  await reloadAll();
}

async function syncNodes(): Promise<void> {
  await run(async () => {
    const payload: Record<string, string> = {};
    if (subjectCode.value) payload.subject_code = subjectCode.value;
    const data = await api<{ created: number }>('/admin/knowledge/sync-nodes', { method: 'POST', json: payload });
    await loadNodes();
    showNotice(`已同步节点：新增 ${data.created} 个（已存在的不会重复添加）。`);
  });
}

async function createSource(): Promise<void> {
  if (!sourceForm.value.name.trim()) {
    showNotice('请填写来源名称。', 'error');
    return;
  }
  await run(async () => {
    const payload: Record<string, string> = {
      name: sourceForm.value.name.trim(),
      source_type: sourceForm.value.source_type,
    };
    if (subjectCode.value) payload.subject_code = subjectCode.value;
    if (sourceForm.value.base_url.trim()) payload.base_url = sourceForm.value.base_url.trim();
    if (sourceForm.value.license_note.trim()) payload.license_note = sourceForm.value.license_note.trim();
    await api('/admin/knowledge/sources', { method: 'POST', json: payload });
    sourceForm.value = { name: '', source_type: 'textbook', base_url: '', license_note: '' };
    await loadSources();
    showNotice('来源已登记。');
  });
}

async function removeSource(src: SourceItem): Promise<void> {
  if (!window.confirm(`删除来源「${src.name}」会同时删除它的所有映射，确定吗？`)) return;
  await run(async () => {
    await api(`/admin/knowledge/sources/${src.id}`, { method: 'DELETE' });
    await loadSources();
    await loadMappings();
    showNotice('来源已删除。');
  });
}

async function createMapping(): Promise<void> {
  const form = mappingForm.value;
  if (!form.node_id || !form.source_id) {
    showNotice('请选择知识点节点和来源。', 'error');
    return;
  }
  await run(async () => {
    const payload: Record<string, unknown> = {
      node_id: form.node_id,
      source_id: form.source_id,
      source_locator: form.source_locator.trim(),
      match_type: form.match_type,
      confidence: Number(form.confidence) || 0,
      status: 'pending',
    };
    if (form.source_title.trim()) payload.source_title = form.source_title.trim();
    if (form.source_url.trim()) payload.source_url = form.source_url.trim();
    if (form.note.trim()) payload.note = form.note.trim();
    await api('/admin/knowledge/mappings', { method: 'POST', json: payload });
    mappingForm.value = {
      node_id: form.node_id,
      source_id: form.source_id,
      source_locator: '',
      source_title: '',
      source_url: '',
      match_type: 'partial',
      confidence: 60,
      note: '',
    };
    await loadMappings();
    showNotice('映射已添加，状态为待校对。');
  });
}

async function reviewOne(id: string, status: 'pending' | 'approved' | 'rejected'): Promise<void> {
  await run(async () => {
    await api(`/admin/knowledge/mappings/${id}/review`, { method: 'PATCH', json: { status } });
    await loadMappings();
    await loadNodes();
    showNotice(`已标记为「${statusLabel(status)}」。`);
  });
}

async function bulkReview(status: 'approved' | 'rejected'): Promise<void> {
  const ids = selectedIds.value;
  if (!ids.length) return;
  await run(async () => {
    const data = await api<{ updated: number }>('/admin/knowledge/mappings/bulk-review', {
      method: 'PATCH',
      json: { ids, status },
    });
    await loadMappings();
    await loadNodes();
    showNotice(`已批量标记 ${data.updated} 条为「${statusLabel(status)}」。`);
  });
}

function startEdit(m: MappingItem): void {
  editingId.value = m.id;
  editForm.value = {
    source_locator: m.source_locator ?? '',
    source_title: m.source_title ?? '',
    source_url: m.source_url ?? '',
    match_type: m.match_type,
    confidence: m.confidence,
    note: m.note ?? '',
  };
}

async function saveEdit(id: string): Promise<void> {
  await run(async () => {
    await api(`/admin/knowledge/mappings/${id}`, {
      method: 'PATCH',
      json: {
        source_locator: editForm.value.source_locator.trim(),
        source_title: editForm.value.source_title.trim() || null,
        source_url: editForm.value.source_url.trim() || null,
        match_type: editForm.value.match_type,
        confidence: Number(editForm.value.confidence) || 0,
        note: editForm.value.note.trim() || null,
      },
    });
    editingId.value = '';
    await loadMappings();
    showNotice('映射已保存。');
  });
}

async function removeMapping(m: MappingItem): Promise<void> {
  if (!window.confirm(`删除映射「${m.node_code} → ${m.source_name}」？`)) return;
  await run(async () => {
    await api(`/admin/knowledge/mappings/${m.id}`, { method: 'DELETE' });
    await loadMappings();
    await loadNodes();
    showNotice('映射已删除。');
  });
}

onMounted(async () => {
  await run(async () => {
    await loadSubjects();
    await Promise.all([loadNodes(), loadSources(), loadMappings()]);
  });
});
</script>

<style scoped>
.km-page { max-width: 1280px; margin: 0 auto; padding: 16px; }
.km-page.embedded { max-width: none; padding: 0; }
.km-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 12px; }
.km-head h1 { margin: 0 0 4px; font-size: 22px; }
.km-muted { color: #6b7280; font-size: 13px; margin: 0; }

/* 顶部分页：图标 + 标签 + 数量 */
.km-tabs { display: flex; gap: 4px; border-bottom: 1px solid #e5e7eb; margin-bottom: 14px; flex-wrap: wrap; }
.km-tab {
  border: 1px solid transparent;
  border-bottom: 0;
  background: none;
  color: #4b5563;
  border-radius: 8px 8px 0 0;
  padding: 8px 14px;
  font-size: 14px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.km-tab:hover { background: #f3f4f6; }
.km-tab.active { background: #eff6ff; border-color: #bfdbfe; border-bottom-color: #eff6ff; color: #1d4ed8; font-weight: 600; }
.km-tab-count { min-width: 20px; text-align: center; padding: 0 6px; border-radius: 999px; background: #e5e7eb; color: #374151; font-size: 12px; line-height: 18px; }
.km-tab.active .km-tab-count { background: #2563eb; color: #fff; }

.km-layout { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 14px; align-items: start; }
@media (max-width: 960px) { .km-layout { grid-template-columns: 1fr; } }

.km-panel { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 14px; margin-bottom: 14px; }
.km-nodes-panel { position: sticky; top: 12px; }
@media (max-width: 960px) { .km-nodes-panel { position: static; } }
.km-panel-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.km-panel-head h2 { margin: 0; font-size: 15px; }
.km-panel > h2 { margin: 0 0 10px; font-size: 16px; }

.km-badge { display: inline-block; min-width: 20px; text-align: center; padding: 0 6px; border-radius: 999px; background: #eef2ff; color: #3730a3; font-size: 12px; line-height: 18px; font-weight: 600; }
.km-section { border: 1px solid #eef0f3; border-radius: 10px; padding: 8px 10px; margin-bottom: 12px; }
.km-section:last-child { margin-bottom: 0; }
.km-section-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: none;
  background: none;
  cursor: pointer;
  padding: 4px 0;
  font-size: 14px;
  font-weight: 600;
  color: #111827;
  text-align: left;
}
.km-section-head:hover { color: #1d4ed8; }
.km-chevron { color: #9ca3af; font-size: 12px; }
.km-section-body { margin-top: 8px; }
.km-tabs-inline { display: flex; gap: 4px; flex-wrap: wrap; margin-left: auto; }
.km-tabs-inline .km-tab { border: 1px solid #d1d5db; background: #fff; border-radius: 999px; padding: 3px 10px; font-weight: 500; }
.km-tabs-inline .km-tab.active { border-color: #2563eb; background: #2563eb; color: #fff; }

.km-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
.km-field { display: inline-flex; flex-direction: column; gap: 4px; font-size: 12px; color: #4b5563; }
.km-field-inline { flex-direction: row; align-items: center; gap: 6px; }
.km-input { border: 1px solid #d1d5db; border-radius: 8px; padding: 7px 9px; font-size: 13px; background: #fff; min-width: 0; color: #111827; }
.km-input:focus { outline: 2px solid #bfdbfe; outline-offset: 1px; border-color: #60a5fa; }
.km-full { width: 100%; box-sizing: border-box; margin-bottom: 8px; }
.km-node-search { margin-bottom: 8px; }

.km-btn {
  border: 1px solid #2563eb;
  background: #2563eb;
  color: #fff;
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}
.km-btn:hover:not(:disabled) { background: #1d4ed8; }
.km-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.km-btn.ghost { background: #fff; color: #2563eb; }
.km-btn.ghost:hover:not(:disabled) { background: #eff6ff; }
.km-btn.ok { background: #16a34a; border-color: #16a34a; }
.km-btn.ok:hover:not(:disabled) { background: #15803d; }
.km-btn.danger { background: #dc2626; border-color: #dc2626; }
.km-btn.danger:hover:not(:disabled) { background: #b91c1c; }

.km-link { border: none; background: none; color: #2563eb; cursor: pointer; padding: 0 4px; font-size: 13px; }
.km-link:hover:not(:disabled) { text-decoration: underline; }
.km-link.ok { color: #16a34a; }
.km-link.danger { color: #dc2626; }
.km-link:disabled { opacity: 0.5; cursor: not-allowed; }

.km-stats { margin-left: auto; font-size: 13px; color: #374151; }
.km-stats b { color: #111827; }
.km-tag { display: inline-block; padding: 1px 6px; border-radius: 999px; background: #eef2ff; color: #3730a3; font-size: 12px; margin-right: 4px; }
.km-source-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.km-source-item { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; padding: 6px 8px; background: #f9fafb; border-radius: 8px; }
.km-source-item .km-link { margin-left: auto; }
.km-empty { color: #6b7280; font-size: 13px; margin: 8px 0 0; }

.km-node-list { display: flex; flex-direction: column; gap: 4px; max-height: 620px; overflow: auto; }
.km-node-item {
  display: flex;
  align-items: center;
  gap: 8px;
  text-align: left;
  border: 1px solid transparent;
  background: #f9fafb;
  border-radius: 8px;
  padding: 6px 8px;
  cursor: pointer;
  font-size: 13px;
  width: 100%;
}
.km-node-item:hover { background: #f3f4f6; }
.km-node-item.active { border-color: #2563eb; background: #eff6ff; }
.km-code { font-weight: 600; color: #1d4ed8; font-size: 12px; white-space: nowrap; }
.km-node-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.km-counts { display: flex; gap: 4px; }
.km-pill { border-radius: 999px; padding: 0 6px; font-size: 11px; line-height: 18px; }
.km-pill.pending { background: #fef3c7; color: #92400e; }
.km-pill.approved { background: #dcfce7; color: #166534; }

.km-form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 6px; margin-bottom: 8px; }
.km-form-grid .km-input { width: 100%; }
.km-filters { margin-top: 4px; }
.km-bulk { padding: 6px 0; border-top: 1px dashed #e5e7eb; border-bottom: 1px dashed #e5e7eb; }
.km-check { display: flex; align-items: center; gap: 4px; font-size: 13px; }
.km-table-wrap { overflow-x: auto; }
.km-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.km-table th, .km-table td { border-bottom: 1px solid #eef0f3; padding: 8px 6px; vertical-align: top; text-align: left; }
.km-table th { color: #6b7280; font-weight: 500; font-size: 12px; white-space: nowrap; background: #fcfcfd; position: sticky; top: 0; }
.km-actions { white-space: nowrap; }
.km-edit-row td { background: #f9fafb; }
.km-status { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; }
.km-status.pending { background: #fef3c7; color: #92400e; }
.km-status.approved { background: #dcfce7; color: #166534; }
.km-status.rejected { background: #fee2e2; color: #991b1b; }
.km-small { font-size: 11px; }

.km-guide-list { margin: 12px 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; font-size: 14px; color: #374151; line-height: 1.6; }
.km-toast { padding: 8px 12px; border-radius: 8px; font-size: 14px; margin: 0 0 12px; }
.km-toast.ok { background: #e8f7ee; color: #146c3a; border: 1px solid #a7e0bc; }
.km-toast.error { background: #fdecec; color: #a81f1f; border: 1px solid #f3b5b5; }
</style>