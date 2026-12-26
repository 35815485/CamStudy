<template>
  <section class="km-page" :class="{ embedded }">
    <header class="km-head">
      <div>
        <h1 v-if="!embedded">知识点对照</h1>
        <p class="km-muted">用国内教材或平台的中文知识点，对照剑桥大纲知识点，作为学生的补充学习资料。审核通过后学生端可见。</p>
      </div>
      <RouterLink v-if="!embedded" class="btn ghost" to="/admin">← 返回管理后台</RouterLink>
    </header>

    <p v-if="notice" class="km-toast" :class="notice.kind">{{ notice.text }}</p>

    <div class="km-tabs" role="tablist" aria-label="知识点对照 面板">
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
      </button>
    </div>

    <!-- 对照：节点、来源、补充资料 -->
    <div v-if="kmTab === 'review'" class="km-layout">
      <aside class="panel km-nodes-panel">
        <div class="panel-head">
          <h2>剑桥大纲知识点 <span class="badge soft">{{ nodes.length }}</span></h2>
        </div>
        <input v-model="nodeSearch" class="input full" placeholder="搜索编号或标题" @keyup.enter="loadNodes" />
        <div v-if="nodes.length" class="node-list">
          <button
            v-for="node in nodes"
            :key="node.id"
            type="button"
            class="node-item"
            :class="{ active: filterNodeId === node.id }"
            @click="filterNodeId = filterNodeId === node.id ? '' : node.id; loadMappings()"
          >
            <span class="code">{{ node.code }}</span>
            <span class="node-title">{{ node.title_zh || node.title_en }}</span>
            <span v-if="node.approved_count" class="pill approved">{{ node.approved_count }}</span>
          </button>
        </div>
        <p v-else class="empty">暂无节点。点「从剑桥知识点同步节点」把已通过的剑桥知识点导入。</p>
      </aside>

      <section class="panel km-main">
        <div class="toolbar">
          <label class="field-inline">
            <span>科目</span>
            <select v-model="subjectCode" class="input" @change="onSubjectChange">
              <option value="">全部科目</option>
              <option v-for="s in subjects" :key="s.code" :value="s.code">{{ s.code }} · {{ s.name_zh || s.name_en }}</option>
            </select>
          </label>
          <button type="button" class="btn" :disabled="busy" @click="syncNodes">从剑桥知识点同步节点</button>
          <button type="button" class="btn ghost" :disabled="busy" @click="reloadAll">刷新</button>
          <span class="stats">
            补充资料 <b>{{ mappings.length }}</b> 条 · 待审核 <b>{{ stats.pending }}</b> · 已发布 <b>{{ stats.approved }}</b> · 已隐藏 <b>{{ stats.rejected }}</b>
          </span>
        </div>

        <!-- 来源 -->
        <div class="section">
          <button type="button" class="section-head" :aria-expanded="sourceOpen" @click="sourceOpen = !sourceOpen">
            <span>来源登记 <span class="badge soft">{{ sources.length }}</span></span>
            <span class="chevron">{{ sourceOpen ? '▾' : '▸' }}</span>
          </button>
          <div v-if="sourceOpen" class="section-body">
            <div class="form-grid">
              <select v-model="sourcePreset" class="input" @change="applySourcePreset">
                <option value="">快捷选择平台链接…</option>
                <option v-for="p in PLATFORM_LINKS" :key="p.url" :value="p.url">{{ p.label }}</option>
              </select>
              <input v-model="sourceForm.base_url" class="input" placeholder="来源主页链接（可下拉选择，也可手动输入）" />
              <input v-model="sourceForm.name" class="input" placeholder="来源名称，如：人教版数学七年级上册" />
              <select v-model="sourceForm.source_type" class="input">
                <option value="textbook">教材</option>
                <option value="platform">平台</option>
                <option value="taxonomy">课标分类</option>
                <option value="other">其他</option>
              </select>
              <input v-model="sourceForm.license_note" class="input" placeholder="版权说明（可选）" />
              <button type="button" class="btn" :disabled="busy" @click="createSource">新增来源</button>
            </div>
            <div v-if="sources.length" class="source-list">
              <div v-for="src in sources" :key="src.id" class="source-item">
                <span class="tag">{{ LABEL.sourceType(src.source_type) }}</span>
                <b>{{ src.name }}</b>
                <span v-if="src.base_url" class="muted">{{ src.base_url }}</span>
                <span v-if="src.license_note" class="muted">· {{ src.license_note }}</span>
                <button class="link-btn danger" type="button" :disabled="busy" @click="removeSource(src)">删除</button>
              </div>
            </div>
            <p v-else class="empty">还没有来源。先登记国内教材或平台，再给剑桥知识点添加补充资料。</p>
          </div>
        </div>

        <!-- 新增补充资料 -->
        <div class="section">
          <button type="button" class="section-head" :aria-expanded="addOpen" @click="addOpen = !addOpen">
            <span>新增补充资料</span>
            <span class="chevron">{{ addOpen ? '▾' : '▸' }}</span>
          </button>
          <div v-if="addOpen" class="section-body">
            <div class="form-grid">
              <select v-model="mappingForm.node_id" class="input">
                <option value="">选择剑桥知识点节点</option>
                <option v-for="node in nodes" :key="node.id" :value="node.id">{{ node.code }} · {{ node.title_zh || node.title_en }}</option>
              </select>
              <select v-model="mappingForm.source_id" class="input">
                <option value="">选择来源</option>
                <option v-for="src in sources" :key="src.id" :value="src.id">{{ src.name }}</option>
              </select>
              <input v-model="mappingForm.source_locator" class="input" placeholder="国内知识点位置，如 七年级上册 第3章第2节" />
              <input v-model="mappingForm.source_title" class="input" placeholder="中文知识点标题（可选）" />
              <select v-model="mappingUrlPreset" class="input" @change="applyMappingUrlPreset">
                <option value="">快捷选择平台链接…</option>
                <option v-for="p in PLATFORM_LINKS" :key="p.url" :value="p.url">{{ p.label }}</option>
              </select>
              <input v-model="mappingForm.source_url" class="input" placeholder="补充资料链接（可下拉选择，也可手动输入）" />
              <select v-model="mappingForm.match_type" class="input">
                <option value="partial">部分对应 (partial)</option>
                <option value="exact">等同 (exact)</option>
                <option value="extension">拓展 (extension)</option>
              </select>
              <label class="field-inline">
                <span>把握 0–100</span>
                <input v-model.number="mappingForm.confidence" class="input" type="number" min="0" max="100" />
              </label>
              <input v-model="mappingForm.note" class="input" placeholder="备注（可选）" />
              <button type="button" class="btn" :disabled="busy" @click="createMapping">添加（待审核）</button>
            </div>
          </div>
        </div>

        <!-- 对照表 -->
        <div class="section">
          <div class="section-head">
            <h2>补充资料表</h2>
          </div>

          <div class="section-body">
            <div class="toolbar">
              <input v-model="mappingSearch" class="input" placeholder="搜索编号 / 来源 / 备注" @keyup.enter="loadMappings" />
              <select v-model="statusFilter" class="input" @change="loadMappings">
                <option value="">全部状态</option>
                <option value="pending">待审核</option>
                <option value="approved">已发布</option>
                <option value="rejected">已隐藏</option>
              </select>
              <button type="button" class="btn ghost" :disabled="busy" @click="loadMappings">搜索</button>
              <button type="button" class="btn ok" :disabled="busy || !selectedIds.length" @click="bulkReview('approved')">通过所选（{{ selectedIds.length }}）</button>
              <button type="button" class="btn ghost" :disabled="busy || !selectedIds.length" @click="bulkReview('rejected')">驳回所选</button>
            </div>

            <p v-if="!mappings.length" class="empty">暂无补充资料记录。</p>
            <div v-else class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th class="check-col">
                      <input type="checkbox" :checked="allSelected" :disabled="!mappings.length" aria-label="全选" @change="onToggleAll" />
                    </th>
                    <th>剑桥知识点</th>
                    <th>国内知识点来源与位置</th>
                    <th>对应</th>
                    <th>把握</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-for="m in mappings" :key="m.id">
                    <tr :class="{ editing: editingId === m.id }">
                      <td class="check-col">
                        <input v-model="selectedIds" type="checkbox" :value="m.id" :aria-label="`选择 ${m.node_code} ${m.source_name}`" />
                      </td>
                      <td>
                        <div class="code">{{ m.node_code }}</div>
                        <div>{{ m.node_title_zh || m.node_title_en }}</div>
                      </td>
                      <td>
                        <div><span class="tag">{{ m.source_name }}</span> {{ m.source_locator }}</div>
                        <div v-if="m.source_title" class="muted">{{ m.source_title }}</div>
                        <a v-if="m.source_url" :href="m.source_url" target="_blank" rel="noopener noreferrer" class="muted">打开补充资料链接</a>
                        <div v-if="m.note" class="muted">备注：{{ m.note }}</div>
                      </td>
                      <td>{{ LABEL.matchType(m.match_type) }}</td>
                      <td>{{ m.confidence }}</td>
                      <td><span class="status" :class="m.status">{{ LABEL.status(m.status) }}</span></td>
                      <td class="actions">
                        <button v-if="m.status !== 'approved'" class="link-btn" type="button" :disabled="busy" @click="reviewOne(m, 'approved')">通过</button>
                        <button v-if="m.status !== 'rejected'" class="link-btn" type="button" :disabled="busy" @click="reviewOne(m, 'rejected')">驳回</button>
                        <button class="link-btn" type="button" @click="startEdit(m)">编辑</button>
                        <button class="link-btn danger" type="button" :disabled="busy" @click="removeMapping(m)">删除</button>
                      </td>
                    </tr>
                    <tr v-if="editingId === m.id" class="edit-row">
                      <td colspan="7">
                        <div class="form-grid">
                          <input v-model="editForm.source_locator" class="input" placeholder="国内知识点位置" />
                          <input v-model="editForm.source_title" class="input" placeholder="中文知识点标题" />
                          <select v-model="editUrlPreset" class="input" @change="applyEditUrlPreset">
                            <option value="">快捷选择平台链接…</option>
                            <option v-for="p in PLATFORM_LINKS" :key="p.url" :value="p.url">{{ p.label }}</option>
                          </select>
                          <input v-model="editForm.source_url" class="input" placeholder="补充资料链接（可下拉选择，也可手动输入）" />
                          <select v-model="editForm.match_type" class="input">
                            <option value="exact">等同 (exact)</option>
                            <option value="partial">部分对应 (partial)</option>
                            <option value="extension">拓展 (extension)</option>
                          </select>
                          <input v-model.number="editForm.confidence" class="input" type="number" min="0" max="100" placeholder="把握 0-100" />
                          <input v-model="editForm.note" class="input" placeholder="备注" />
                        </div>
                        <div class="toolbar">
                          <button class="btn ok" type="button" :disabled="busy" @click="saveEdit(m.id)">保存</button>
                          <button class="btn ghost" type="button" @click="editingId = ''">取消</button>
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
    <div v-else class="panel guide">
      <h2>使用说明</h2>
      <p class="muted">
        这个页面用来把「国内教材 / 平台的中文知识点」对照到「剑桥大纲知识点」，作为学生的补充学习资料。审核通过后学生端在对应剑桥知识点下可见。
      </p>
      <ol class="guide-list">
        <li><b>选择科目</b>：在「对照」页面的操作栏选择科目；选「全部科目」可以一次看所有科目。</li>
        <li><b>同步剑桥知识点</b>：点「从剑桥知识点同步节点」，把该科目已通过的剑桥知识点导入为节点。已存在的不会重复添加。</li>
        <li><b>登记来源</b>：展开「来源登记」，在「快捷选择平台链接」下拉里选平台（国家中小学智慧教育平台、精品课、cn-math-taxonomy），也可以手动输入链接；再填来源名称、类型和版权说明，点「新增来源」。</li>
        <li><b>添加补充资料</b>：展开「新增补充资料」，选择剑桥知识点节点和来源，填写国内知识点位置（如七年级上册 第3章第2节）、中文知识点标题、补充资料链接（同样可下拉选择或手动输入）、对应类型、把握（0–100）和备注，点「添加（待审核）」。</li>
        <li><b>审核补充资料</b>：新添加的记录是「待审核」。在「补充资料表」里勾选记录，或点表头复选框全选，再点「通过所选」或「驳回所选」；也可以点单行的「通过 / 驳回」。只有「已发布」的记录学生端可见。</li>
        <li><b>管理补充资料</b>：在「补充资料表」里搜索、编辑或删除记录；点「打开补充资料链接」可查看原页面。</li>
        <li><b>按知识点查看</b>：左侧「剑桥大纲知识点」列出每个节点及其补充资料数量，点节点可只看该节点的补充资料。</li>
      </ol>
      <p class="muted">提示：「全部科目」下登记来源时不会绑定科目；如需按科目区分，请先在上方选择具体科目再登记。国内平台内容只作参考和链接引用，不要整段复制。</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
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
type Status = MappingItem['status'];

/** 用户之前提供的国内平台链接 */
const PLATFORM_LINKS: Array<{ label: string; url: string; type: string; name: string }> = [
  { label: '国家中小学智慧教育平台', url: 'https://basic.smartedu.cn', type: 'platform', name: '国家中小学智慧教育平台' },
  { label: '国家中小学智慧教育平台 · 精品课', url: 'https://jpk.basic.smartedu.cn', type: 'platform', name: '国家中小学智慧教育平台·精品课' },
  { label: 'cn-math-taxonomy（国内数学课标知识点）', url: 'https://github.com/xiaoyang111222/cn-math-taxonomy', type: 'taxonomy', name: 'cn-math-taxonomy 数学课标知识点' },
];

/** 枚举 → 显示文本的统一表，避免散落在模板和方法里 */
const SOURCE_TYPE_LABEL: Record<string, string> = { textbook: '教材', platform: '平台', taxonomy: '课标分类', other: '其他' };
const MATCH_TYPE_LABEL: Record<MappingItem['match_type'], string> = { exact: '等同', partial: '部分', extension: '拓展' };
const STATUS_LABEL: Record<Status, string> = { pending: '待发布', approved: '已发布', rejected: '已隐藏' };

const LABEL = {
  sourceType: (v: string) => SOURCE_TYPE_LABEL[v] ?? v,
  matchType: (v: MappingItem['match_type']) => MATCH_TYPE_LABEL[v] ?? v,
  status: (v: Status) => STATUS_LABEL[v] ?? v,
};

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
const statusFilter = ref<'' | Status>('');
const selectedIds = ref<string[]>([]);
const filterNodeId = ref('');
const editingId = ref('');
const sourceOpen = ref(true);
const addOpen = ref(true);

const tabs: Array<{ value: KmTab; label: string }> = [
  { value: 'review', label: '对照' },
  { value: 'guide', label: '使用说明' },
];

const sourceForm = ref({ name: '', source_type: 'platform', base_url: '', license_note: '' });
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

const sourcePreset = ref('');
const mappingUrlPreset = ref('');
const editUrlPreset = ref('');

function findPreset(url: string) {
  return PLATFORM_LINKS.find((p) => p.url === url);
}

function applySourcePreset(): void {
  const preset = findPreset(sourcePreset.value);
  if (!preset) return;
  sourceForm.value.base_url = preset.url;
  if (!sourceForm.value.name.trim()) sourceForm.value.name = preset.name;
  sourceForm.value.source_type = preset.type;
}

function applyMappingUrlPreset(): void {
  const preset = findPreset(mappingUrlPreset.value);
  if (preset) mappingForm.value.source_url = preset.url;
}

function applyEditUrlPreset(): void {
  const preset = findPreset(editUrlPreset.value);
  if (preset) editForm.value.source_url = preset.url;
}

function showNotice(text: string, kind: 'ok' | 'error' = 'ok'): void {
  notice.value = { text, kind };
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = null; }, 3500);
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

/** 组装查询参数：只放有值的，避免干扰 */
function buildQuery(extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (subjectCode.value) params.set('subject_code', subjectCode.value);
  for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v);
  return params.toString();
}

async function loadNodes(): Promise<void> {
  const data = await api<{ nodes: NodeItem[] }>(`/admin/knowledge/nodes?${buildQuery({ q: nodeSearch.value.trim() })}`);
  nodes.value = data.nodes ?? [];
}

async function loadSources(): Promise<void> {
  const data = await api<{ sources: SourceItem[] }>(`/admin/knowledge/sources?${buildQuery()}`);
  sources.value = data.sources ?? [];
}

async function loadMappings(): Promise<void> {
  const data = await api<{ mappings: MappingItem[]; stats: { pending: number; approved: number; rejected: number } }>(
    `/admin/knowledge/mappings?${buildQuery({
      node_id: filterNodeId.value,
      status: statusFilter.value,
      q: mappingSearch.value.trim(),
      limit: '300',
    })}`,
  );
  mappings.value = data.mappings ?? [];
  stats.value = data.stats ?? { pending: 0, approved: 0, rejected: 0 };
  // 列表刷新后清掉勾选，避免误操作已不在列表里的记录
  selectedIds.value = [];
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
    const f = sourceForm.value;
    const payload: Record<string, string> = { name: f.name.trim(), source_type: f.source_type };
    if (subjectCode.value) payload.subject_code = subjectCode.value;
    if (f.base_url.trim()) payload.base_url = f.base_url.trim();
    if (f.license_note.trim()) payload.license_note = f.license_note.trim();
    await api('/admin/knowledge/sources', { method: 'POST', json: payload });
    sourceForm.value = { name: '', source_type: 'platform', base_url: '', license_note: '' };
    sourcePreset.value = '';
    await loadSources();
    showNotice('来源已登记。');
  });
}

async function removeSource(src: SourceItem): Promise<void> {
  if (!window.confirm(`删除来源「${src.name}」会同时删除它的所有补充资料，确定吗？`)) return;
  await run(async () => {
    await api(`/admin/knowledge/sources/${src.id}`, { method: 'DELETE' });
    await loadSources();
    await loadMappings();
    showNotice('来源已删除。');
  });
}

/** 公共字段组装：把表单值转成接口参数，可选字段为空时不发 */
function mappingPayload(f: typeof mappingForm.value): Record<string, unknown> {
  const p: Record<string, unknown> = {
    node_id: f.node_id,
    source_id: f.source_id,
    source_locator: f.source_locator.trim(),
    match_type: f.match_type,
    confidence: Number(f.confidence) || 0,
    status: 'pending',
  };
  if (f.source_title.trim()) p.source_title = f.source_title.trim();
  if (f.source_url.trim()) p.source_url = f.source_url.trim();
  if (f.note.trim()) p.note = f.note.trim();
  return p;
}

function resetMappingForm(): void {
  mappingForm.value = {
    node_id: '',
    source_id: '',
    source_locator: '',
    source_title: '',
    source_url: '',
    match_type: 'partial',
    confidence: 60,
    note: '',
  };
  mappingUrlPreset.value = '';
}

async function createMapping(): Promise<void> {
  const form = mappingForm.value;
  if (!form.node_id || !form.source_id) {
    showNotice('请选择剑桥知识点节点和来源。', 'error');
    return;
  }
  await run(async () => {
    await api('/admin/knowledge/mappings', { method: 'POST', json: mappingPayload(form) });
    resetMappingForm();
    await loadMappings();
    await loadNodes();
    showNotice('补充资料已添加，待审核。');
  });
}

function startEdit(m: MappingItem): void {
  editingId.value = m.id;
  editUrlPreset.value = '';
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
  const f = editForm.value;
  await run(async () => {
    await api(`/admin/knowledge/mappings/${id}`, {
      method: 'PATCH',
      json: {
        source_locator: f.source_locator.trim(),
        source_title: f.source_title.trim() || null,
        source_url: f.source_url.trim() || null,
        match_type: f.match_type,
        confidence: Number(f.confidence) || 0,
        note: f.note.trim() || null,
      },
    });
    editingId.value = '';
    await loadMappings();
    showNotice('补充资料已保存。');
  });
}

/** 全选 / 取消全选当前列表 */
function onToggleAll(e: Event): void {
  const checked = (e.target as HTMLInputElement).checked;
  selectedIds.value = checked ? mappings.value.map((m) => m.id) : [];
}

const allSelected = computed(
  () => mappings.value.length > 0 && selectedIds.value.length === mappings.value.length,
);

async function bulkReview(status: Status): Promise<void> {
  if (!selectedIds.value.length) return;
  const ids = [...selectedIds.value];
  await run(async () => {
    await api('/admin/knowledge/mappings/bulk-review', {
      method: 'PATCH',
      json: { ids, status },
    });
    await loadMappings();
    await loadNodes();
    showNotice(status === 'approved' ? `已通过 ${ids.length} 条，学生端可见。` : `已驳回 ${ids.length} 条。`);
  });
}

async function reviewOne(m: MappingItem, status: Status): Promise<void> {
  await run(async () => {
    await api(`/admin/knowledge/mappings/${m.id}/review`, {
      method: 'PATCH',
      json: { status },
    });
    await loadMappings();
    await loadNodes();
    showNotice(status === 'approved' ? '已通过，学生端可见。' : '已驳回。');
  });
}

async function removeMapping(m: MappingItem): Promise<void> {
  if (!window.confirm(`删除补充资料「${m.node_code} → ${m.source_name}」？`)) return;
  await run(async () => {
    await api(`/admin/knowledge/mappings/${m.id}`, { method: 'DELETE' });
    await loadMappings();
    await loadNodes();
    showNotice('补充资料已删除。');
  });
}

onMounted(async () => {
  await run(async () => {
    const data = await api<{ subjects?: SubjectItem[] } | SubjectItem[]>('/subjects?limit=200');
    subjects.value = Array.isArray(data) ? data : (data.subjects ?? []);
    await Promise.all([loadNodes(), loadSources(), loadMappings()]);
  });
});
</script>

<style scoped>
.km-page { max-width: 1280px; margin: 0 auto; padding: 16px; }
.km-page.embedded { max-width: none; padding: 0; }
.km-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 12px; }
.km-head h1 { margin: 0 0 4px; font-size: 22px; }
.muted { color: #6b7280; font-size: 13px; margin: 0; }
.small { font-size: 11px; }

/* 顶部分页 */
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
}
.km-tab:hover { background: #f3f4f6; }
.km-tab.active { background: #eff6ff; border-color: #bfdbfe; border-bottom-color: #eff6ff; color: #1d4ed8; font-weight: 600; }

.km-layout { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 14px; align-items: start; }
@media (max-width: 960px) { .km-layout { grid-template-columns: 1fr; } }

.panel { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 14px; margin-bottom: 14px; }
.km-nodes-panel { position: sticky; top: 12px; }
@media (max-width: 960px) { .km-nodes-panel { position: static; } }
.panel-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.panel-head h2 { margin: 0; font-size: 15px; }
.panel > h2 { margin: 0 0 10px; font-size: 16px; }

.badge { display: inline-block; min-width: 20px; text-align: center; padding: 0 6px; border-radius: 999px; background: #eef2ff; color: #3730a3; font-size: 12px; line-height: 18px; font-weight: 600; }


.section { border: 1px solid #eef0f3; border-radius: 10px; padding: 8px 10px; margin-bottom: 12px; }
.section:last-child { margin-bottom: 0; }
.section-head {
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
.section-head:hover { color: #1d4ed8; }
.section-head h2 { margin: 0; font-size: 15px; }
.chevron { color: #9ca3af; font-size: 12px; }
.section-body { margin-top: 8px; }
.tabs-inline { display: flex; gap: 4px; flex-wrap: wrap; margin-left: auto; }
.pill-tab { border: 1px solid #d1d5db; background: #fff; border-radius: 999px; padding: 3px 10px; font-size: 13px; cursor: pointer; }
.pill-tab.active { border-color: #2563eb; background: #2563eb; color: #fff; }

.toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
.field-inline { display: inline-flex; flex-direction: row; align-items: center; gap: 6px; font-size: 12px; color: #4b5563; }


.stats { margin-left: auto; font-size: 13px; color: #374151; }
.stats b { color: #111827; }
.tag { display: inline-block; padding: 1px 6px; border-radius: 999px; background: #eef2ff; color: #3730a3; font-size: 12px; margin-right: 4px; }
.source-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.source-item { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; padding: 6px 8px; background: #f9fafb; border-radius: 8px; }
.source-item .link-btn { margin-left: auto; }
.empty { color: #6b7280; font-size: 13px; margin: 8px 0 0; }

.node-list { display: flex; flex-direction: column; gap: 4px; max-height: 620px; overflow: auto; }
.node-item {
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
.node-item:hover { background: #f3f4f6; }
.node-item.active { border-color: #2563eb; background: #eff6ff; }
.code { font-weight: 600; color: #1d4ed8; font-size: 12px; white-space: nowrap; }
.node-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pill { border-radius: 999px; padding: 0 6px; font-size: 11px; line-height: 18px; }
.pill.pending { background: #fef3c7; color: #92400e; }
.pill.approved { background: #dcfce7; color: #166534; }

.form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 6px; margin-bottom: 8px; }
.form-grid .input { width: 100%; }

.table-wrap { overflow-x: auto; }
.table { width: 100%; border-collapse: collapse; font-size: 13px; }
.table th, .table td { border-bottom: 1px solid #eef0f3; padding: 8px 6px; vertical-align: top; text-align: left; }
.table th { color: #6b7280; font-weight: 500; font-size: 12px; white-space: nowrap; background: #fcfcfd; position: sticky; top: 0; }
.check-col { width: 28px; text-align: center; }
.actions { white-space: nowrap; }
.edit-row td { background: #f9fafb; }
.status { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; }
.status.pending { background: #fef3c7; color: #92400e; }
.status.approved { background: #dcfce7; color: #166534; }
.status.rejected { background: #fee2e2; color: #991b1b; }

.guide-list { margin: 12px 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; font-size: 14px; color: #374151; line-height: 1.6; }
.check { display: flex; align-items: center; gap: 4px; font-size: 13px; }
.km-toast { padding: 8px 12px; border-radius: 8px; font-size: 14px; margin: 0 0 12px; }
.km-toast.ok { background: #e8f7ee; color: #146c3a; border: 1px solid #a7e0bc; }
.km-toast.error { background: #fdecec; color: #a81f1f; border: 1px solid #f3b5b5; }
</style>
