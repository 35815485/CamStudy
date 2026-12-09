# SPEC · CamStudy 剑桥国际课程自学平台

> 目标仓库：`https://github.com/35815485/CamStudy.git`
> 文档版本：v1.0（2026-12）｜文档定位：**交给编码 Agent 的开发规格书**
> 阅读顺序：0 背景 → 1 约束 → 2 数据模型 → 3 API → 4 模块 → 5 阶段任务与验收 → 6 禁止事项

---

## 0. 背景与目标

### 0.1 这是什么
面向 Cambridge IGCSE / AS / A2（A Level）学生的 Web 自学与备考平台，跑通：

```
大纲定位 → 双语知识点学习 → 练习/组卷/模考（按 mark scheme 判分）
→ 错题本 + FSRS 复习 → 统一词汇表（双语 + 发音）
→ 学情诊断 → AI 启发式辅导 → 互动组件（后期）
```

### 0.2 首批范围（8 科，只做这些，别扩）

| 代码 | 科目 | 资格 | Tier | 卷结构 | 判分特点 |
|---|---|---|---|---|---|
| **0580** | Mathematics | IGCSE | Core / Extended | Core: P1(non-calc 1h30/80)+P3(calc 1h30/80)；Ext: P2(2h/100)+P4(2h/100) | 结构化计算，按步骤给分 |
| **0625** | Physics | IGCSE | Core / Extended | (P1或P2 MCQ 45m/40) + (P3或P4 1h15/80) + (P5或P6 实验 20%) | 计算 + 解释题 + 实验技能 |
| **0610** | Biology | IGCSE | Core / Extended | 同 0625 结构 | 定义/过程描述 + 数据解释 |
| **0620** | Chemistry | IGCSE | Core / Extended | 同 0625 结构 | 方程式/计算/解释 |
| **0606** | Additional Mathematics | IGCSE | **无** | P1(2h/80)+P2(2h/80)，各 50% | 纯结构化推导，步骤分重 |
| **0460** | Geography | IGCSE | 无 | P1(地理主题)+P2(地理技能)+ (Component 3 Coursework 或 P4 替代 coursework) | **卷内选择题组**（P1 三选一×25 分） |
| **0495** | Sociology | IGCSE | 无 | P1(2h/80, 含 15min 阅读, 54%) + P2(1h45/70, 46%) | **必答 + 选答**（P1 必答 1 + 选 1；P2 四选二） |
| **0511** | English as a Second Language (Count-in Speaking) | IGCSE | **无** | P1 Reading&Writing(50%) + P2 Listening(50min/40, 25%) + P3 Speaking(10–15min/40, 25%) | **语言科**：听说读写；口语用**评分量表（band descriptors）**，不是得分点 |

> 注意三点（做错会连锁出错）：
> 1. **0511 不分 Core/Extended**（已取消分层），`has_tier=false`，不得套 0580 的分层逻辑。
> 2. **0606 / 0460 / 0495 也无 tier**。
> 3. **0511 的口语、0460 的 coursework 不能用 mark scheme 点值判分**，要走 rubric bands / 评分维度。

### 0.3 第二批（AS & A Level，6 科，框架必须从第一天就兼容）

| 代码 | 科目 | 资格 | Tier | 卷结构与组合 | 权重 |
|---|---|---|---|---|---|
| **9709** | Mathematics | AS & A Level | 无 | AS = `P1+P2` / `P1+P4` / `P1+P5`；A Level = `P1+P3+P4+P5` 或 `P1+P3+P5+P6` | AS 60/40；AL 30/30/20/20 |
| **9231** | Further Mathematics | AS & A Level | 无 | AS = `P1+(P3 或 P4)`；AL = `P1+P2+P3+P4` | AS 60/40；AL 30/30/20/20 |
| **9702** | Physics | AS & A Level | 无 | AS = `P1+P2+P3`；AL = 五卷全考（或 AS 携带 + `P4+P5`） | AS 31/46/23；AL 15.5/23/11.5/38.5/11.5 |
| **9700** | Biology | AS & A Level | 无 | 同 9702 五卷结构 | 同上 |
| **9701** | Chemistry | AS & A Level | 无 | 同 9702 五卷结构 | 同上 |
| **9696** | Geography | AS & A Level | 无 | AS = `P1(核心自然)+P2(核心人文)`；AL = `P1..P4` | P1/P2 各 25%，P3/P4 各 25% |

> **第二批的三条结构要点**
> 1. **AS 可单独认证**：`qualifications` 必须支持 `AS` 独立发证（等级 a–e），与 IGCSE 完全不同。
> 2. **A2 不是独立资格**：系统里**不允许创建"A2 独立"的考试/证书**，只能作为 A Level 后半段；`A_LEVEL = AS + A2`。
> 3. **跨科目前置**：9231 默认 9709 已修（P2 明确假设 9709 的 M1/M2、S1/S2）；需建 `subject_prerequisites`。

### 0.4 框架兼容要求（第二批能不能用，全看这几条阶段 1 是否建好）

| 能力 | 必须从阶段 1 就存在 | 否则后果 |
|---|---|---|
| `qualification` 含 AS / A2 / A_LEVEL | 枚举与 `paper_combos.qualification` 同时支持 | 第二批要重构考试表 |
| AS 独立考试入口 | `exams.qualification='AS'` 可单独建卷、单独出证 | AS 学生无法结课 |
| A2 非独立校验 | 建 A2 独立卷时**拒绝**，必须挂 A Level | 出现非法"A2 证书" |
| `carry_forward` | AS 成绩快照 + 有效期 | A Level 预估与通过率全错 |
| `LO.content_stage` | AS / A2 标记，A2 默认 AS 已掌握 | 诊断无法回溯 AS 缺口 |
| 双评分体系 | `grading_scales` 同时存 a–e 与 A*–E | 等级预估串味 |
| `subject_prerequisites` | 9231←9709、9700←0610 等 | 学习路径推荐不合理 |
| `paper_sections` | 9696 的"Section A 必答 + Section B 选 1" | 组卷缺覆盖 |
| 版本隔离 | 每科独立 syllabus 版本 | 新旧题混用 |

### 0.5 内容投放节奏（14 科不等于 14 科全量内容）
- **全部 14 科**：阶段 1 完成"代码索引 + 试卷结构 + 卷组规则 + 大纲骨架"（结构化数据，不含正文）
- **精铺 4 科（首批）**：0580、0625、0610、0620 各 1 个完整单元（30–50 题），用于跑通判分与报告
- **骨架 3 科（首批）**：0606、0460、0495 各 1 单元 + 5–10 道样例题
- **语言科 1 科**：0511 先做 P1 Reading & Writing 一个单元 + 听力音频样例（音频进 R2）
- **第二批 6 科**：阶段 3 起投放，先 9709 + 9702 各 1 单元；其余四科先建结构化骨架

### 0.6 明确不做（Non-goals）
- 不做国内 K12 课标内容
- 不做原生 App（只做 Web，平板响应式）
- 不做 IM 自动推送（不做飞书/微信/Telegram 机器人）
- 不做服务端大规模爬虫集群、不做服务端 PDF 解析、不做服务端 OCR
- 不内置、不分发任何受版权保护的真题/教材原文
- 不部署 DeepTutor（仅参考其提示词与交互流程）

---

## 1. 硬约束（违反即返工）

### 1.1 平台与部署
- 前端：**Vue 3 + Vite + TypeScript + Naive UI**，部署 Cloudflare Pages
- 后端：**Hono + Cloudflare Workers**（单 Worker，`/api/*`）
- 存储：**D1**（业务数据，支持 FTS5）、**R2**（PDF/图片/音频）、**KV**（缓存/会话）
- 定时：**Cron Triggers**；长任务用 Queues（可选，付费）
- 禁止引入：Postgres、Redis、Celery、Docker、Puppeteer、Python 服务

### 1.2 Cloudflare 限制的应对（必须遵守）
| 限制 | 应对 |
|---|---|
| Worker CPU 仅 10ms（免费） | 服务端只做 I/O（DB、fetch、R2），不做解析/计算 |
| 无持久进程 | 用 Cron + 短任务；不设计常驻 worker |
| 内存/CPU 不足以跑 PDF/OCR | **PDF 解析、OCR、PDF 生成全部放浏览器端**（pdf.js / tesseract.js / 打印 CSS） |
| D1 容量与查询性能 | 只存结构化小字段；大文本进 R2；建索引 + FTS5 |

### 1.3 版权红线
1. **不自动遍历抓取 past papers / mark scheme**，只提供"管理员逐份点击抓取"的接口。
2. 每次抓取必须记录：操作人、时间、来源 URL、R2 key、hash、合规声明勾选。
3. 原始 PDF 仅管理员可取，不提供公开外链；支持一键删除快照与派生草稿。
4. 大纲 PDF 同理：只存 R2 供解析，**不整段搬运官方正文**，描述须改写并审核。
5. 所有导入内容默认 `pending`，**审核通过才对学生可见**。

### 1.4 资格规则（最容易做错，必须严格）
- `qualification ∈ {IGCSE, IGCSE_9_1, O_LEVEL, AS, A2, A_LEVEL}`
- **`tier` 仅 IGCSE 有值（Core / Extended），AS/A2 必须为 NULL**
- 组卷必须校验合法卷组，禁止自由拼卷：
  - 9709：AS = `P1+P2` / `P1+P4` / `P1+P5`；A Level = `P1+P3+P4+P5` 或 `P1+P3+P5+P6`
  - 9702：AS = `P1+P2+P3`；A Level = 五卷全考，或 AS carry forward + `P4+P5`
  - 0580：Core = `P1+P3`；Extended = `P2+P4`
  - 0625 / 0610 / 0620：(P1 或 P2) + (P3 或 P4) + (P5 或 P6)
  - 0606：`P1+P2`
  - 0460：`P1+P2` + (Component 3 或 `P4`)
  - 0495：`P1+P2`
  - 0511：`P1+P2+P3`（无 tier）
  - 9709：AS = `P1+P2` / `P1+P4` / `P1+P5`；A Level = `P1+P3+P4+P5` / `P1+P3+P5+P6`
  - 9231：AS = `P1+(P3 或 P4)`；A Level = `P1+P2+P3+P4`
  - 9702 / 9700 / 9701：AS = `P1+P2+P3`；A Level = `P1+P2+P3+P4+P5`
  - 9696：AS = `P1+P2`；A Level = `P1+P2+P3+P4`

### 1.4.1 卷内选题规则（比"卷组合法"更容易漏）
以下科目**不是"整卷全答"**，组卷时必须存"章节 + 选几题"：
- **0460**：P1 三个 section 各选 1 题（每题 25 分）；不得随机拼凑导致覆盖缺失
- **0495**：P1 必答数据回应题 1 道 + 从 2 道里选 1 道；P2 从 4 道里选 2 道
- 数据模型必须支持：`paper_sections(section_key, title_en/zh, choose_count, question_count, marks_per_q)`
- 组卷 API 返回"未覆盖 section"的错误，不允许静默成功

### 1.4.2 非点值判分（语言科与 coursework）
- **0511 口语**：4 个维度（grammar / vocabulary / development / pronunciation），每维 0–10，按 **band descriptors** 打分 → 存 `rubric_bands`
- **0460 Component 3 / P4**：coursework 评分按 AO 维度（12 分×5 项），同样走 rubric
- 这类题目 `grading_mode ∈ {mark_points, rubric}`；`rubric` 题不显示"得分点"，显示评分维度与档位描述
- 等级预估按资格独立：IGCSE `A*–G`、AS `a–e`、A Level `A*–E`，**不得共用换算**
- AS 成绩需可记录 `carry_forward`（考季、卷号、分数、有效期）

### 1.5 双语与发音（贯穿所有模块）
- 所有面向学生的文本成对存储：`*_en` / `*_zh`；**禁止前端机翻兜底**
- 前端三档语言模式：`English only` / `中文 only` / `Bilingual`（默认英上中下）
- 译文状态：`machine` / `human`；未校对在学生端标"参考译文"
- 发音：**Web Speech API**，voice 优先 `en-GB`；单词点读 + 句子整读 + 语速调节；封装统一组件

### 1.6 词汇表（硬性要求）
- 大纲、知识点、题干、选项、解析、mark scheme 中的术语**全部抽取**进统一 `vocabulary`
- 去重合并（大小写/单复数归一；近义但不可互换者保留区分，如 speed ≠ velocity）
- 词条默认 `pending`，人工校对 `approved` 后才对学生展示
- 页面内已收录术语高亮可点击，弹卡片（音标 + 发音 + 中英释义 + 来源）

### 1.7 AI 与模型（多组自备 + 自动降级）
- 用户可在后台配置**多组自家 API**（`llm_providers`，`type=user_own`），可增删改、调优先级、启停，保存即生效（DB 优先于 env）
- 路由：按 `priority` 依次尝试启用的自备组；单组 401/403/429/5xx/超时/连续 3 次失败 → 冷却 30 分钟 → 切下一组
- 全部自备组失效后，才进入降级链（Cloudflare Workers AI → 用户配置的免费档），受 `LLM_ALLOW_3P_FALLBACK` 总开关控制
- **按能力限用途**：辅导对话与主观题评分只允许 `capability=strong`；仅剩弱模型时**禁用评分并提示"AI 评分暂不可用"**，禁止弱模型硬评
- 全部失效 → **优雅关闭 AI**，判分/错题/FSRS/词汇必须照常可用
- Cloudflare Workers AI 以 `cf_worker_ai` 虚拟 provider 进入降级链：`LLM_CF_ENABLED=true` 且配置 `[ai]` binding 时生效，**排在全部自备组之后、普通第三方之前**；不落库、不需要 API Key，仍受 `LLM_ALLOW_3P_FALLBACK` 总开关约束
- 每次调用写 `llm_call_logs`；Cron 每 15 分钟健康检查写 `llm_health_logs`

### 1.8 检索（RAG 三模式）
- `RAG_MODE ∈ {fts, vector, off}`，**默认 `fts`**（D1 FTS5，零成本）
- `vector`：Workers AI embedding + Vectorize（付费计划可选）
- `off`：不检索，直接注入 `LO + 题干 + mark_scheme + 错因摘要`
- 统一接口 `retrieve(query, scope) → chunks[]`，切换只改实现；`fts` 无命中回退 `off`
- AI 输出必须可追溯到 LO 编号或得分点

### 1.9 划词释义与发音（**音频优先：mp3 → Web Speech**）

**交互**：英文文本中，仅对 `vocabulary` 已收录术语高亮可点击 → 弹 Tooltip（单词 / IPA / 中英释义 / 发音按钮 / 加入生词本）。中文不划词。

**发音优先级（硬规则，不得颠倒）**

| 顺序 | 来源 | 条件 |
|---|---|---|
| 1 | **R2 预生成 mp3** | `vocabulary.audio_r2_key` 非空 → 播放该音频 |
| 2 | **Web Speech API** | 无 mp3 或播放失败 → `SpeechSynthesis`，voice 优先 `en-GB` |
| 3 | 静默 | 两者都不可用 → 不发声，UI 不报错 |

**实现要求**
1. 前端统一 `speakTerm(word)`：先查本地 `audio_url`（由 API 返回签名/代理地址），`Audio` 播放；`error / 404 / 超时 500ms` 自动降级到 SpeechSynthesis。
2. **单实例播放**：新发音开始前 `stop()` 上一条（Audio 与 Speech 都要停），禁止叠加。
3. 预取：hover 或列表进入视口时 `preload` 音频，点击零延迟。
4. 整句朗读只用 SpeechSynthesis（不预生成整句 mp3，成本不可控）；仅**词条**用 mp3。
5. R2 音频命名 `audio/{subject_code}/{sha1(word_norm)}.mp3`，`Cache-Control: immutable`；对外用 Worker 代理取流，不暴露桶直链。
6. mp3 生成走后台批量任务（阶段 4）：按词频排序，先做高频学科术语；同一 `word_norm` 只生成一次。
7. 音频规格：mp3 单声道 64kbps，单条约 10–20KB，词条级缓存成本可控。
8. 无 mp3 时**不得阻塞交互**：Tooltip 立刻显示文字，音频异步就绪后按钮才可点。

**数据字段**：`vocabulary.ipa`、`vocabulary.audio_r2_key`（可空）、`audio_status ∈ {none, generating, ready, failed}`。

---

## 2. 数据模型（D1）

> 约定：双语字段成对；所有表含 `created_at` / `updated_at`；金额与分值用 INTEGER（最小单位）。

### 2.1 用户与权限
```sql
users(id, role TEXT /*student|tutor|admin*/, email UNIQUE, name_en, name_zh,
      pwd_hash, pwd_salt, status, prefs_json TEXT)
user_links(student_id, tutor_id)
sessions(token, user_id, expires_at, created_at)
```

### 2.2 科目代码与资格
```sql
subject_codes(code TEXT PRIMARY KEY, variant, site_section, title_en, title_zh,
              canonical_url, qualifications_json, has_tier INTEGER, grading_scale,
              syllabus_versions_json, status, confidence REAL,
              source_hash, last_synced_at)
```
- `site_section ∈ {igcse, igcse_9_1, o_level, as_a_level, lower_secondary, ipq}`
- **代码不按号段推断资格**（`4024` 是 O Level、`9709` 是 AS/A Level），一律以索引为准

```sql
subjects(id, code UNIQUE, code_family, name_en, name_zh, qualification_set_json,
         has_tier, grading_scale, status)
subject_prerequisites(subject_id, prerequisite_subject_id, kind /*required|assumed*/, note_en, note_zh)
syllabus_versions(id, subject_id, version, exam_years_json, valid_from, valid_to, r2_key)
subject_papers(id, subject_id, paper_type, tier, duration_min, marks,
               weight REAL, qtype, is_practical INTEGER, grading_mode /*mark_points|rubric*/)
paper_sections(id, subject_paper_id, section_key, title_en, title_zh,
               choose_count, question_count, marks_per_q)
rubric_bands(id, subject_id, rubric_key, dimension_en, dimension_zh,
             band INTEGER, score_min, score_max, descriptor_en, descriptor_zh)
paper_combos(id, subject_id, qualification, papers_json)
grading_scales(key, qualification, bands_json)  -- A*-G / a-e / A*-E
units(id, subject_id, syllabus_version_id, parent_id, order_index, title_en, title_zh)
learning_outcomes(id, unit_id, code, title_en, title_zh, tier_scope,
                  content_stage /*AS|A2|NULL*/, prerequisite_ids_json,
                  content_en, content_zh, status)
```

### 2.3 题库
```sql
questions(id, subject_id, qualification, tier /*IGCSE only*/, syllabus_version_id,
          paper_type, question_type, difficulty, source_type, source_ref, source_url,
          stem_en, stem_zh, options_en_json, options_zh_json, correct_answer,
          marks_max INTEGER, mark_scheme_en_json, mark_scheme_zh_json,   -- 逐条得分点，必填（rubric 题除外）
          grading_mode /*mark_points|rubric*/, rubric_key,
          explanation_en, explanation_zh, examiner_note_en, examiner_note_zh,
          vocab_ids_json, status /*pending|approved|rejected*/, created_by)
question_attachments(id, question_id, r2_key, kind)
```
**约束：结构化题必须至少 1 条得分点，否则拒绝入库（422）。**

### 2.4 练习与模考
```sql
exams(id, title_en, title_zh, exam_type /*topic|custom|paper_sim*/,
      subject_id, qualification, paper_combo_json, duration_min, total_marks,
      question_ids_json, status)
attempts(id, exam_id, student_id, started_at, submitted_at, time_used_sec,
         score, max_score, ai_feedback_en, ai_feedback_zh, review_status)
attempt_answers(id, attempt_id, question_id, answer_json,
                marks_gained, marks_max, feedback_en, feedback_zh, error_tags_json)
```

### 2.5 错题与进度（FSRS）
```sql
error_records(id, student_id, question_id, first_wrong_at,
              error_tags_json, lo_ids_json, vocab_ids_json,
              fsrs_stability REAL, fsrs_difficulty REAL, fsrs_reps, fsrs_lapses,
              due_at, is_mastered INTEGER)
learning_progress(id, student_id, lo_id, status, mastery_score REAL, last_practiced_at)
learning_logs(id, student_id, action, target_type, target_id, duration_sec, meta_json)
```
错因标签固定五类：`misread_command_word` / `misunderstanding_definition` / `calculation_error` / `poor_exam_technique` / `confusing_similar_concepts`。

### 2.6 词汇
```sql
vocabulary(id, term_en UNIQUE, term_zh, ipa, pos, definition_en, definition_zh,
           subject_code, qualification, source_type,
           translation_status /*machine|human*/, status /*pending|approved|rejected*/,
           audio_r2_key)
vocab_sources(id, vocab_id, source_type, source_id, excerpt_en, excerpt_zh)
vocab_reviews(id, student_id, vocab_id, fsrs_* , due_at)
```

### 2.7 导入与真题抓取
```sql
import_jobs(id, source_type /*url|file|ocr|paper*/, submitted_by, status,
            raw_r2_key, error, created_at)
import_drafts(id, job_id, draft_type /*lo|question|vocab*/, payload_json,
              source_url, status /*pending|approved|rejected*/, reviewed_by, review_note)
paper_fetch_jobs(id, admin_id, subject_code, exam_year, series, paper, variant,
                 source_url, r2_key, hash, declaration_accepted INTEGER,
                 status, created_at)
```

### 2.8 AI 与检索
```sql
llm_providers(id, name, type /*user_own|cf_worker_ai|third_party_free*/,
              base_url, model_name, api_key_enc, priority, enabled,
              timeout_ms, allowed_use_json /*tutor|score|translate|extract*/,
              capability /*strong|weak*/, status, fail_count, cooldown_until,
              last_ok_at, last_error)
llm_call_logs(id, provider_id, model_name, purpose, prompt_tokens, completion_tokens,
              latency_ms, status, error_code, created_at)
llm_health_logs(id, provider_id, ok INTEGER, latency_ms, checked_at)
ai_sessions(id, student_id, attempt_id, messages_json, created_at)
rag_docs(id, scope, ref, r2_key)
rag_chunks(id, doc_id, chunk_index, content, meta_json)
rag_chunks_fts(content)  -- FTS5 虚表
carry_forward(id, student_id, subject_id, as_series, papers_json, marks, expires_at)
```

---

## 3. API 契约（Hono，业务接口统一前缀 `/api/v1`）

> 健康检查例外：`/api/health` 与 `/api/v1/health` 同时存在（均返回 200），其余业务接口一律 `/api/v1/*`。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/auth/register` `/auth/login` `/auth/logout` | PBKDF2 + HMAC Cookie |
| GET | `/subjects?code=` | 按代码查科目（命中 `subject_codes`） |
| POST | `/admin/subjects/index` | 抓 sitemap 建代码索引（管理员） |
| POST | `/admin/subjects/:code/build` | 建档：抓主页 → 取 syllabus PDF → 建草稿 |
| GET | `/subjects/:id/syllabus` | 大纲树（units + LOs） |
| GET | `/los/:id` `/los/:id/questions` | 知识点与关联题 |
| GET/POST/PATCH | `/questions` `/questions/:id` | 题库 CRUD（校验得分点） |
| POST | `/exams/validate` | **校验卷组合法性**（组卷前必调） |
| POST | `/exams` | 建卷（topic/custom/paper_sim） |
| POST | `/attempts` `/attempts/:id/submit` | 开始/提交作答（服务端判分） |
| GET | `/attempts/:id/report` | 报告（按 LO 拆分） |
| GET | `/errors?filters=` PATCH `/errors/:id` | 错题本 |
| POST | `/reviews/schedule` | FSRS 计算到期 |
| GET | `/vocab?q=` GET `/vocab/:id` | 词汇表 |
| POST | `/import/url` `/import/text` | 导入（URL / 文本），产出 drafts |
| POST | `/papers/preview` | 列真题候选（不下载） |
| POST | `/papers/fetch` | **逐份抓取**（需 `declaration_accepted=true`） |
| DELETE | `/papers/:id` | 删除快照与派生草稿 |
| POST | `/ai/tutor` (SSE) `/ai/diagnose` `/ai/variant` | AI 能力 |
| GET/POST/PATCH/DELETE | `/admin/llm/providers` | 多组模型配置 |
| POST | `/admin/llm/providers/:id/test` | 单组连通性测试 |
| GET | `/admin/llm/logs` `/admin/llm/health` | 观测 |
| GET | `/reports/weekly` | 学情周报 |

统一响应：`{ ok: true, data }` / `{ ok: false, error: { code, message } }`。
鉴权：Cookie `sid`（HttpOnly, SameSite=Lax）；`role` 从 session 查表，不信任前端。

### 3.1 阶段 1 补充接口（上表未列但验收必需，2026-12 与需求方确认后追加）

| 方法 | 路径 | 说明 | 对应验收 |
|---|---|---|---|
| GET | `/auth/me` | 当前会话用户与角色（前端判角色必需） | P1-03 |
| POST | `/import/file` | PDF 原文上传 R2（仅存 key，解析在浏览器），返回 `job_id` | P1-11 / G2 |
| GET/PATCH | `/admin/import-drafts` `/admin/import-drafts/:id` | 草稿列表与审核（approve/reject），审核前学生端不可见 | P1-11 |
| PATCH | `/admin/questions/:id/status` | 题目审核（pending→approved/rejected） | P1-06 / P1-11 |
| PATCH | `/admin/vocab/:id/status` | 词条校对（pending→approved/rejected） | P1-10 |
| POST | `/admin/vocab/extract` | 从 LO/题干抽取术语，产出 `vocabulary(pending)` | P1-10 |
| POST | `/admin/vocab/bookmark` 或 `/vocab/:id/bookmark` | 加入生词本（Tooltip 按钮） | E7 |
| GET | `/vocab/:id/audio` | Worker 代理 R2 音频流，`Cache-Control: immutable`，不暴露桶直链 | 1.9 / E1–E3 |
| PATCH | `/attempt-answers/:id/score` | 结构化题人工/复核判分（阶段 1 无 AI 判分时用） | B4 |
| POST | `/ai/draft-score` | 主观题建议分；弱模型时返回 `AI_SCORE_UNAVAILABLE` | C6 |

### 3.2 阶段 1 对第 2 章表结构的补充字段（需阶段 3 兼容，先建好）

| 表 | 补充字段 | 原因 |
|---|---|---|
| `paper_combos` | `weights_json TEXT NULL` | 9709/9702 等同一科目 AS 与 AL 各卷权重不同，单列 `weight` 装不下 |
| `exams` | `tier TEXT NULL` | 0580 Core/Extended 建卷需记录分层 |
| `vocabulary` | `audio_status TEXT NOT NULL DEFAULT 'none'` | 1.9 要求 `none/generating/ready/failed` |

卷内选题规则的建卷请求约定：当某卷存在 `paper_sections` 时，`POST /exams` 必须按 `sections: [{paper_type, section_key, question_ids[]}]` 提交覆盖情况；缺 section 或数量不符一律 400 `VALIDATION_FAIL`，不允许静默成功。

### 3.3 阶段 2 补充接口（M13 建档 / M14 抓取，2026-12 确认后追加）

| 方法 | 路径 | 说明 | 对应验收 |
|---|---|---|---|
| POST | `/admin/subjects/:code/build` | M13 第一步：索引命中 → 抓主页 → 取 syllabus PDF → 存 R2 → 建 `subject_build_jobs`（可传 `homepage_url` / `syllabus_url` 覆盖） | M13 |
| GET | `/admin/subjects/build` | 建档任务列表（可按 `code` 过滤） | M13 |
| GET | `/admin/subjects/build/:jobId` | 任务详情（解析草稿 + 人工确认版） | M13 |
| GET | `/admin/subjects/build/:jobId/file` | 管理员取回 syllabus PDF，供浏览器 pdf.js 解析；不提供公开直链 | M13 / 1.2 |
| POST | `/admin/subjects/build/:jobId/draft` | 浏览器抽出的文本回传，服务端只提取结构化字段，生成单元/LO/试卷表草稿 | M13 |
| PATCH | `/admin/subjects/build/:jobId` | 人工确认：修订 `syllabus_version` 与 `paper_combos`（A2 不得出现） | M13 |
| POST | `/admin/subjects/build/:jobId/publish` | 发布：写 `units` / `learning_outcomes`（新 LO 为 pending）/ `subject_papers` / `paper_combos` | M13 |
| GET | `/admin/papers` | 抓取留痕列表（管理员） | D2 |
| POST | `/papers/preview` | 列页面上的 PDF 候选链接，不下载 | M14 |
| GET | `/papers/:id/file` | 管理员取回真题原文；学生 403，不提供公开外链 | D4 |
| DELETE | `/papers/:id` | 删除 R2 原文、同来源派生草稿与留痕记录 | D5 |

- 抓取请求字段用 `compliance_confirm=true`（ACCEPTANCE D1 口径），落库到 `paper_fetch_jobs.declaration_accepted`。
- `PAPER_FETCH_ENABLED` 默认 `false`；未开启时 `POST /papers/fetch` 返回 403 `PAPER_FETCH_DISABLED`，本地自测才在 `.dev.vars` 打开。
- 同一管理员两次抓取间隔小于 `PAPER_FETCH_MIN_INTERVAL_SEC` 返回 429 `RATE_LIMITED`；批量 URL 因入参只接受单条字符串而直接 400。
- 阶段 2 新增表：`subject_build_jobs`、`question_learning_outcomes`、`ai_score_drafts`（迁移 `0005_phase2.sql`）；`attempts` 增 `deadline_at` / `is_overtime`；`paper_fetch_jobs` 增 `content_type` / `size_bytes` / `file_name`。

### 3.4 阶段 2 补充：Excel 导入固定列模板（2026-12 确认）

> 解析在浏览器（SheetJS）完成，逐行调用 `POST /questions` 走同一套 Zod + 业务校验；任一行失败只记录日志，不中断其它行。
> 多选题/多值列用 `|` 分隔；得分点列用 `|` 分隔条目、条目内用 `::分数` 指定分值（省略按 1 分）。

| 列名 | 必填 | 说明 |
|---|---|---|
| 题号 | 否 | 写入 `source_ref`；命中 LO 编号时自动建立 `question_learning_outcomes` 关联 |
| 科目代码 | 是 | 必须是已存在科目（如 `9709`） |
| 资格 | 否 | 缺省取科目首个资格；A2 仍受"不允许独立 A2"约束 |
| tier | 否 | 仅 IGCSE 分层科目填写 Core/Extended；AS/A2/A_LEVEL 必须留空 |
| 试卷 | 是 | 卷号，如 `P1` |
| 题型 | 是 | 如 `single_choice` / `multiple_choice` / `structured` |
| 题干EN | 是 | 英文题干 |
| 题干ZH | 是 | 中文题干（禁止前端机翻兜底） |
| 选项EN | 否 | `A. ...|B. ...` |
| 选项ZH | 否 | 与 EN 一一对应 |
| 正确答案 | 否 | 客观题必填 |
| 满分 | 是 | 正整数 |
| 评分方式 | 否 | `mark_points`（默认）/ `rubric` |
| rubric_key | 否 | `grading_mode=rubric` 时填写（如 `0511_speaking`） |
| 得分点EN | 条件 | `mark_points` 必填，格式 `point::2|point2` |
| 得分点ZH | 否 | 与 EN 条目顺序对应 |
| 解析EN | 否 | 英文解析 |
| 解析ZH | 否 | 中文解析 |
| 考官提示EN | 否 | 写入 `examiner_note_en`（教师版 PDF 展示） |
| 考官提示ZH | 否 | 写入 `examiner_note_zh` |






---

## 4. 模块规格（12 + 2）

### M1 大纲与资格规则
- 表：`subject_codes / subjects / syllabus_versions / subject_papers / paper_combos / grading_scales / units / learning_outcomes`
- 交付：代码索引、建档流水线（见 1.4 + M13）、卷组合法性校验函数 `validatePaperCombo(subject, qualification, papers)`

### M2 知识点页
双语讲解（Markdown + KaTeX）+ 术语高亮（点词弹卡 + 发音）+ 例题分步（含得分点 + Examiner note）+ 关联题/词汇/组件 + 学习状态。

### M3 题库
双语并排编辑；`mark_scheme_en/zh` 为逐条数组；支持 Excel 导入（列固定）；导入校验（缺得分点/缺 tier 直接拒绝）。

### M4 练习与模考
Topic 练习 → 专项 → 组卷（先 `validatePaperCombo`）→ 计时（服务端记 `started_at`，前端倒计时，提交时校验超时）→ 判分（客观题自动；结构化题 AI 建议 + 人工确认）→ 报告 → 浏览器端生成 PDF。

### M5 错题本
自动收集 + 手动收藏；五类错因；变式题草稿；**FSRS（`ts-fsrs`）**；筛选与导出。

### M6 词汇表
抽取 → 去重 → pending → 校对 → approved；卡片复习；CSV（Anki 兼容）导出。

### M7 导入
URL（Worker fetch + HTMLRewriter）、文件（浏览器 pdf.js → 文本 → API）、OCR（浏览器 tesseract.js）；统一进 `import_drafts`。

### M8 双语与发音
三档模式；`useSpeak()` 组件；`en-GB` 优先；语速可调。

### M9 AI 辅导
Prompt 模板（剑桥导师 / command word / 得分点 / 不直给答案）；多 provider 路由与熔断（见 1.7）；SSE 流式。

### M10 互动课堂（阶段 4）
H5P 渲染；AI 输出 `[[LAB:key]]` 标记；xAPI 结果回传上下文。

### M11 学情诊断
LO 热力图、薄弱链（回溯 AS 缺口）、模考趋势、按资格独立的等级预估、周报。

### M12 OCR（阶段 4）
浏览器端 tesseract.js；只预填，人工校正，不参与判分。

### M13 科目代码建档
输入 `9709` → 索引命中 → 抓主页 → 取 PDF → 解析试卷表与 LO → 预览 → 人工确认 `paper_combos` → 发布。

### M14 真题手动抓取
逐份勾选 + 合规声明 + 留痕 + 限速 + 可删除（见 1.3）。

---

## 5. 阶段任务与验收标准

### 阶段 1（MVP，2–3 周）

| ID | 任务 | 验收标准 |
|---|---|---|
| P1-01 | 仓库骨架：`apps/web`、`apps/api`、`packages/shared`、`migrations`、`wrangler.toml` | `wrangler dev` 可起；`/api/health` 与 `/api/v1/health` 均返回 200 |
| P1-02 | D1 迁移（第 2 章全部表） | `wrangler d1 migrations apply` 成功；重复执行幂等 |
| P1-03 | 认证与角色 | 注册/登录/登出；学生访问 `/admin/*` 返回 403 |
| P1-04 | 代码索引 | 8 个代码全部命中且资格正确：0580/0625/0610/0620/0606/0460/0495/0511 → IGCSE；`4024` → O Level；`9709` → AS/A Level |
| P1-05 | 大纲树 API + 页面 | 8 科全部可浏览骨架；0580/0625/0610/0620 各 1 单元完整；**0511 的 `has_tier=0` 且不出现 Core/Extended** |
| P1-06 | 题库 CRUD | 新建缺 `mark_scheme` 的题返回 422；双语字段可并存 |
| P1-07 | Topic 练习 + 客观题判分 | 答完即出分；`attempt_answers.marks_gained` 正确 |
| P1-08 | 错题收集 + FSRS | 答错自动入 `error_records`；`due_at` 由 ts-fsrs 计算 |
| P1-09 | 双语渲染 + 发音 | 三档切换生效；点术语弹卡并播放 `en-GB` |
| P1-10 | 词汇抽取 | 从 LO/题干抽取术语进 `vocabulary(pending)`；重复不新建 |
| P1-11 | 导入 v1（文本/PDF） | 粘贴文本或上传 PDF（浏览器解析）→ 产出 `import_drafts(pending)`；审核前学生端不可见 |
| P1-12 | AI 辅导 v1 + 多 provider | 后台加 2 组自备 API 可按优先级切换；禁用第 1 组后自动走第 2 组；提示词含得分点且不直给答案 |

### 阶段 2
M13 建档全流程、M14 真题手动抓取、组卷校验、计时模考、AI 建议分 + 人工确认、按 LO 报告、双 PDF 导出、Excel 导入、错题/词汇导出。

### 阶段 3
| ID | 任务 | 验收标准 | 状态 |
|---|---|---|---|
| P3-01 | 第二批 6 科建档（9709 9231 9702 9700 9701 9696） | 每科 `paper_combos` 正确：9709 AS 三选一、AL 两套；9231 AS = P1+P3/P4；9702 等五卷 | ✅ 种子数据已就绪（A7 通过）；M13 联网重抓可选 |
| P3-02 | AS 独立认证链路 | 学生只考 AS → 可出 a–e 成绩单；不强制 A2 | ✅ 已完成：`qualification_results` 快照 + `/attempts/:id/result`；未配分数线只出百分比 |
| P3-03 | A2 依赖校验 | 建 A2 独立考试返回 400；A Level 必须能关联 AS 成绩或 carry_forward | ✅ 已完成：A2 建卷 400（既有 `validatePaperCombo`）；A Level 在 `POST /attempts` 强制校验 AS 成绩 / carry_forward |
| P3-04 | 跨前置关系 | 9231 学习路径提示"建议先修 9709"；9700 提示 0610 | ✅ 已完成：`subject_prerequisites` 数据 + `/subjects?code=` 返回 `prerequisites` + 详情卡「先修建议」可点击跳转（A12/A13 自动化） |
| P3-05 | FSRS 全量调度 + Cron、AI 变式题、学情诊断与前置缺口、批量导入增强、FTS 索引重建 | 每日到期计算正确；诊断能指出 AS 缺口 | ✅ 已完成（commit `1bf2823`）：A 项 FTS 索引重建 `/admin/rag/rebuild`；B 项复习自评 + 每日到期归一 cron；C 项 `/me/diagnose`（薄弱 LO + AS 缺口回溯）；D 项 `/ai/variant`；E 项 `/admin/questions/batch`（多 LO 累加）。验收 P3-11~P3-15 全过 |

### 阶段 4

> 优先级（需求方 2026-12-08 确认）：command word 专项 → OCR 图片导入 → 等级预估（结构与录入能力）→ H5P；平板适配随页面迭代顺手优化，不单独排期。
> 验收编号：R2 音频缓存沿用 `P4-01`~`P4-11`；后续各项分别用 `P4-CW-*`（command word）、`P4-OCR-*`、`P4-GR-*`（等级预估）、`P4-H5P-*`，避免 ID 冲突。

| ID | 任务 | 验收标准 | 状态 |
|---|---|---|---|
| P4-A | R2 音频缓存（TTS 批量生成） | 复用 LLM provider 框架扩展 TTS 类型；按词频优先、幂等跳过、分批执行；无 provider 返回 503 且不污染状态 | ✅ 已完成（commit `5e73985`）；验收 `P4-01`~`P4-08` 自动化通过，`P4-09`~`P4-11` 待接真实 provider |
| P4-B | command word 专项 | 建 command word 词表与答题要求；按 `misread_command_word` 错因做专项练习与统计 | ✅ 已完成：0008 迁移（10 词条 + 题干回填）+ `detectCommandWord` 服务（6 个识别用例 + 2 个统计用例）+ `commandWordRoutes` 5 个端点（词表 / 单词详情 + 下挂题目 / 学生统计 / admin 改写 / 校正单题）+ 前端 CommandWordsPage.vue；验收 `P4-CW-01~13` 全绿 |
| P4-C | OCR 图片导入 | 浏览器端 tesseract.js + CDN 语言包；识别结果进 `import_drafts`，人工校正后入库；Worker 不承担识别算力 | ✅ 已完成：`lib/ocr.ts` CDN 动态加载（仅 `eng`）+ 管理后台导入页入口；验收 `P4-OCR-01~04`（人工，实测置信度 95%） |
| P4-D | 等级预估（结构与录入） | 支持按科目 + 考季 + 组件配置分数线；初始档位留空、不臆造；无匹配分数线时前端只展示得分率 | ✅ 已完成：`grade_boundaries` 表（0009）+ `estimateGrade` 服务（8 个单测全覆盖，原始分优先 / 得分率回退 / NO_BOUNDARIES 不臆造）+ `GET/PUT/DELETE /grade-boundaries` 端点（幂等替换先删后插）+ 前端录入页 `/grade-boundaries`（admin 可编辑，学生只读）。验收 `P4-GR-01~11` 后端全绿 |
| P4-E | H5P 互动课堂 | H5P 渲染 + AI `[[LAB:key]]` 标记 + xAPI 结果回传；首批组件待定（SPEC 第 9 节待确认第 6 条） | ✅ 已完成：0010 迁移（`h5p_content` + `h5p_results`，content.json 存 R2、D1 只存元数据 + h5p_r2_key）+ Worker `/raw` 代理不暴露桶直链 + 3 核心组件 E2E（ImageHotspot / DragText / Chart）+ bulk-status 审核 + `resolve-labels` 双匹配 + 前端 H5pPage.vue + H5pRenderer.vue（CDN 动态加载）。验收 `P4-H5P-01~24` |
| P4-F | 平板适配 | 触控目标、横竖屏、宽表格滚动随页面迭代优化 | 🔄 伴随项，不单独排期 |

### 阶段 5（可选）
Vectorize 语义检索、实验技能专项、导师多学生面板。

---

## 6. 禁止事项（Agent 必须遵守）

1. 不得用号段推断资格（`4024` 是 O Level）。
2. 不得让 AS/A2 出现 `tier` 值。
3. 不得跳过 `validatePaperCombo` 直接建卷。
4. 不得允许"只有最终答案"的题入库。
5. 不得自动批量抓取真题；只保留逐份手动接口。
6. 不得把原始真题 PDF 对外公开或提供外链。
7. 不得在 Worker 内跑 PDF 解析 / OCR / 图像处理。
8. 不得引入 Postgres / Redis / Celery / Docker / Python 运行时。
9. 不得用弱模型给主观题打分；不得在未授权时把学生作答发给第三方。
10. 不得把 AI 生成内容直接上线（必须 `machine + pending`）。
11. 不得在前端对缺失的 `_zh` 字段做机翻兜底。
12. 不得把 `site_section` 之外的线索用于判定资格。
13. 不得给 0511 / 0606 / 0460 / 0495 设置 tier（这些科目已无分层）。
14. 不得把 0511 口语、0460 coursework 当 mark points 判分，必须走 rubric bands。
15. 不得忽略 0460 / 0495 的卷内选题规则（section 覆盖、选答数量），不得静默组卷成功。
16. 不得把 8 科的目标理解成"8 科都要全量内容"：阶段 1 只精铺 4 科，其余建骨架。
17. 不得给 9xxx（9709/9702/9700/9701/9231/9696）设置 tier。
18. 不得创建"A2 独立资格"的考试或证书；A2 只能作为 A Level 的后半段。
19. 不得把 AS 的 a–e 与 A Level 的 A*–E 混用同一套等级换算。
20. 不得让 9231 脱离 9709 的前置关系独立推荐学习路径（A2 数学假设 9709 内容）。

---

## 7. 建议目录结构

```
camstudy/
├─ apps/web/                 # Vue3 + Vite + TS + Naive UI
│   ├─ src/components/       # SpeakButton, TermTooltip, QuestionCard, MarkSchemePanel
│   ├─ src/pages/            # dashboard, syllabus, lo, practice, exam, report, errors, vocab, ai, admin/*
│   └─ src/lib/              # pdfjs, tesseract, pdfgen, fsrs
├─ apps/api/                 # Hono Worker
│   ├─ routes/               # auth, subjects, syllabus, questions, exams, attempts, errors,
│   │                        # vocab, import, papers, ai, admin, reports, results
│   ├─ services/             # grading, paperRule, fsrs, glossary, llmRouter, qualificationResults
│   ├─ ports/                # 业务端口：config / blob / llm / tasks / repositories（平台无关）
│   ├─ adapters/             # 端口实现：d1/*、r2、llmClient、taskScheduler
│   ├─ tasks/                # 后台任务本体（Cron / waitUntil 只做触发器）
│   ├─ container.ts          # createPorts(env)：唯一依赖装配点
│   └─ index.ts              # 读绑定 → 装配 → 转交路由
├─ packages/shared/          # Zod schema + 类型（前后端共用）
├─ migrations/               # 0001_init.sql ...
├─ docs/SPEC.md
└─ wrangler.toml
```

---

## 8. 给 Agent 的开场指令（可直接粘贴）

```
请在 https://github.com/35815485/CamStudy.git 上开发。

必读：docs/SPEC.md（本文件）。严格遵守第 1 章硬约束与第 6 章禁止事项。

第一步只做阶段 1 的 P1-01 ~ P1-05：
1) 搭 monorepo 骨架与 wrangler.toml（Pages + 单 Worker + D1 + R2 + KV）
2) 写 D1 迁移 SQL（SPEC 第 2 章，含 FTS5 虚表、paper_sections、rubric_bands）
3) 实现认证（PBKDF2 + HMAC Cookie）与角色校验
4) 实现 subject_codes 索引（抓 sitemap_seo.xml）与 /api/subjects?code= 查询，
   必须能正确识别 8 个首批代码（0580 0625 0610 0620 0606 0460 0495 0511），
   且不得把 4024 误判为 IGCSE
5) 实现大纲树 API 与只读页面（8 科骨架 + 4 科各 1 单元样例；0511 无 tier）

要求：
- 每个 PR 只做一组任务，附验收命令与截图/日志；
- 所有重计算放浏览器端，Worker 只做 I/O；
- 双语字段一律成对，不做前端机翻；
- 完成后在 README 写"如何本地跑 + 如何部署 + 验收清单"。
```

---

## 9. 待确认（不阻塞阶段 1）

1. **社会学按哪个代码**：按"首批 IGCSE"的定位默认 **0495（IGCSE Sociology）**。若你实际要的是 A Level 社会学（**9699**），需改成 AS/A2，卷结构完全不同（P1/P2 + P3/P4），请确认后再建档。
2. 0511 已按无分层（`has_tier=false`）建模；若同时要 0510（Speaking endorsement，口语单独计级），需单独建模为"独立证书"。
3. `RAG_MODE` 是否长期停在 `fts`（建议是）。
4. 第二批内容投放顺序已定：9709 + 9702 先行（阶段 3），其余四科随其后；如需调整请说明。
5. 分享链接是否对未登录用户开放（token 有效期策略）。
6. H5P 首批组件选哪 3 个（建议 image-hotspot / drag-text / chart）。

> （注：部分内容由豆包 AI 生成）