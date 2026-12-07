# AGENT_NOTES · 开发注意事项（必读）

> 仓库：`https://github.com/35815485/CamStudy.git`
> 先读本文件，再读 `SPEC.md`（实现细则）、`ACCEPTANCE.md`（自测）、`PLAN.md`（排期）。
> 一句话原则：**框架面向 14 科（含 AS/A Level）设计，不得写死 IGCSE；版权、资格校验、LLM 链路、发音优先级是四个高频翻车点。**

---

## 1. 资格与科目规则（最高频出错）

1. **tier 只属于部分 IGCSE 科目**
   - `AS / A2 / A_LEVEL` 的 `tier` 永远为 `null`，代码里不给它们绑 Core/Extended。
   - 不是所有 IGCSE 都有 tier：**0495、0460、0511、0606 无 tier**，录数据时不要强行补。
2. **A2 不能独立**
   - 创建"独立 A2 考试/证书"一律拒绝（`VALIDATION_FAIL`）。
   - A Level = AS + A2；**AS 是独立资格**，可单独出 a–e 成绩。
   - AS 成绩单 = `qualification_results` 快照（一次签发不随判分变化）；`grading_scales` 未配 `min_percent` 时只出百分比、`grade=null`，不得臆造分数线。
   - A Level 依赖校验在**学生开始作答**（`POST /attempts`）做：显式 `carry_forward_id` → 同科目未过期 carry_forward → 已签发 AS 成绩单，否则 `400 AS_RESULT_REQUIRED`。`exams` 是公共卷、不绑学生，因此不能在建卷时校验。
3. **等级换算分开**：IGCSE `A*–G`、AS `a–e`、A Level `A*–E`，不得共用同一函数。
4. **代码不能靠前缀猜资格**：`4024` 是 O Level、`9709` 是 AS/A Level；一律以 `subjects.qualification_set_json` 为准（`subject_codes` 只有 `site_section / canonical_url` 等索引字段，没有 `qual_type`）。新增科目只插数据，不改表结构。
5. **卷组规则全部配置化**（`paper_combos` JSON），禁止硬编码 `P1+P2`；同时支持**卷内选题规则**（0460 三选一、0495 必答+选答、9696 Section A 必答 + B 选一）。
6. **两种判分模式都要支持**：`mark_points`（得分点）与 `rubric`（band 量表，用于 0511 口语、0460 coursework、essay）。

---

## 2. 版权红线（不可越界）

1. **禁止自动批量抓取 past papers / mark scheme / examiner reports**；不写定时批量任务。
2. 真题只开"管理员逐份手动点击"接口：
   - 必须 `compliance_confirm=true` 才可发起；
   - 每次写 `paper_fetch_jobs`（操作人、时间、URL、R2 key、hash、状态）；
   - 有总开关 `PAPER_FETCH_ENABLED` 与限速；
   - PDF 存 R2，学生不可直链访问；可一键删除。
3. 通用爬虫（粘贴 URL）同样留痕，只产出草稿，人工审核后才入库。
4. 大纲解析只提结构化字段（编号/标题/试卷参数），长文本须改写后审核，不整段搬运。

---

## 3. LLM 多组、熔断与降级

1. 顺序固定：**先按优先级用完所有 `user_own` 自备组**，全挂之后才进降级链。
2. 单组失败（401/403/429/5xx/超时/连续 3 次）→ 冷却 30 分钟 → 切下一组；恢复后自动回主。
3. 降级链受 `LLM_ALLOW_3P_FALLBACK` 控制；关闭时自备全挂就直接关 AI，不外发学生数据。
4. **用途隔离**：主观判分/辅导只给 `capability=strong` 且 `allowed_use` 允许的模型；弱模型禁止打分。
5. Key 用 AES-GCM 加密存 D1，后台只显示掩码。
6. 每次调用写 `llm_call_logs`；Cron 每 15 分钟健康探测，写 `llm_health_logs`，后台显示 ok/cooling/error。
7. 全部不可用 → **优雅关闭 AI**，判分/错题/FSRS/词汇照常。
8. AI 生成内容（题、变式、翻译、术语）一律 `machine + pending`，不得直发。
9. 辅导风格：识别 command word → 定位 mark scheme 得分点 → 脚手架引导 → **不直接给答案**。

---

## 4. Cloudflare 约束

1. Worker 只做 I/O：鉴权、路由、D1、R2、校验、转发、日志。
2. **重活全部放浏览器**：PDF 解析（pdf.js）、OCR（tesseract.js）、PDF 导出、公式识别。
3. 存储分工：D1 结构化数据 / R2 文件 / KV 缓存 / Cron 定时；Cron 不做批量爬题。
4. 不引入 Postgres、Redis、Celery、Docker、Puppeteer、Python 运行时。

---

## 5. 双语、词汇与发音

1. 所有内容字段成对 `*_en / *_zh`，**禁止前端机翻兜底**。
2. 三档语言模式：English / 中文 / 双语（默认英上中下）。
3. 术语全量抽取进统一词汇表，`pending → approved` 才展示；去重但**近义不可互换者保留**（speed ≠ velocity）。
4. **划词仅对已收录术语高亮**，普通单词不高亮（否则长文本 DOM 卡死）；中文不划词。
5. 发音优先级**不可颠倒**：
   - ① `vocabulary.audio_r2_key` 有值 → 播 mp3；
   - ② 无 mp3 或播放失败 → Web Speech API（voice 优先 `en-GB`）；
   - ③ 都不可用 → 静默，不报错。
6. 单实例播放：新发音前先 `stop()` 上一条（Audio 与 Speech 都要停），禁止叠音。
7. 词条用 mp3；**整句朗读只用 Web Speech**（不预生成整句，成本不可控）。
8. R2 音频路径 `audio/{subject}/{sha1(word_norm)}.mp3`，`Cache-Control: immutable`，经 Worker 代理取流，不暴露桶直链。
9. mp3 由后台批量任务生成（阶段 4），按词频优先，同一 `word_norm` 只生成一次。
10. 无 mp3 时 Tooltip 立即显示文字，音频异步就绪后再启用按钮。

---

## 6. 模考、练习、复习

1. 建卷前必须 `validatePaperCombo`，非法组合直接拦截，不许静默成功。
2. 失分统计按 **LO 维度**聚合，不是只算总分。
3. 复习固定用 `ts-fsrs`，不要自己写 SM-2。
4. 错题关联原题 + 作答记录 + 错因标签（五类）。
5. 报告：站内查看 + PDF 导出 + 分享链接；**不做 IM 自动推送**。

---

## 7. 提交与工程规范

1. 先做阶段 1（P1-01～P1-12），自测过再进下一阶段，不要一次堆全功能。
2. 一个功能一个 PR/commit，附验收命令；提交前按 `ACCEPTANCE.md` 自测。
3. 接口统一 `/api/v1`（健康检查 `/api/health`、`/api/v1/health` 并存）；成功 `{ok:true,data}`，失败 `{ok:false,error:{code,message}}`（不再使用扁平 `code/msg`）。
4. 权限三分：admin / tutor / student；抓取、模型配置、建档仅 admin。
5. 删除走高危软删/归档，保留追溯；资格校验、卷组校验、LLM 熔断处写业务注释。
6. 不新建重复表；扩字段用迁移，不手改线上结构。

---

## 8. 阶段兼容（重中之重）

- 阶段 1 建表与校验时就要预留 AS/A2 全部规则，**不要等阶段 3 再重构**。
- 第二批 6 科（9709、9231、9702、9700、9701、9696）只是后续录数据，核心代码不得写死 IGCSE 逻辑。
- `subject_prerequisites` 必须支持（9231 ← 9709、9700 ← 0610），学习路径要能提示"建议先修"。

---

## 9. 禁止清单（速查）

- ❌ 自动批量抓取真题/评分标准
- ❌ 给 AS/A2 设 tier
- ❌ 允许独立 A2 考试
- ❌ 明文保存 LLM Key
- ❌ 弱模型用于主观评分
- ❌ AI 生成内容不经审核上线
- ❌ 硬编码科目与卷组规则
- ❌ 在 Worker 跑重 CPU 任务
- ❌ 绕过合规勾选与抓取日志
- ❌ **发音先 Web Speech 再 mp3（顺序反了即返工）**

## 可移植性目标：支持未来脱离 Cloudflare Workers，迁移至自建 Node 服务

阶段 1、阶段 2 存量代码尽量在不破坏现有自测的前提下逐步对齐；后续所有新开发代码必须遵守：
所有业务核心逻辑（组卷资格校验、判分、词汇、审核、错题、LLM 调用）**不直接强绑定 Cloudflare Workers 平台原语**。

规则清单：
1. 数据库：不要直接裸写 `env.D1`。封装 Repository 层，对外暴露 `getXXX / saveXXX` 这类纯业务接口；D1 只是该接口的一个实现。后续迁移到 Postgres / SQLite 时，仅替换 Repository 实现即可。
2. 对象存储（音频、附件）：抽象 BlobStorage 接口（`getAudio`、`putFile`），R2 只是该接口的实现。
3. AI 提供者：抽象统一的 LLM 客户端接口，`env.AI`（Workers AI）、OpenAI 兼容地址都是不同 provider 实现。业务层只调用统一的评分 / 解释方法。
4. HTTP 入口保持轻薄：Worker 的 `fetch(request, env, ctx)` 只做三件事：读取环境绑定、实例化存储 / AI 等依赖实例、转交通用路由；业务规则不能写在 Worker 入口内。
5. 后台任务：Cron、`ctx.waitUntil` 仅作为触发器，任务业务本身抽成独立纯函数，未来可由 node cron / Bull 等调度器执行。
6. 环境变量：业务配置由统一配置模块注入，不要散落在业务函数内部。
7. 存量阶段 1/2 代码：**已于 2026-12-07 完成收拢**（等价重构、接口零变更）：业务层不再直接使用 `env.DB` / `env.BUCKET` / `env.AI` / Cron；SQL 只允许出现在 `adapters/d1/*`。
8. 落地结构（新代码必须沿用）：`ports/`（config / blob / llm / tasks / repositories）定义业务接口；`adapters/`（d1、r2、llmClient、taskScheduler）提供平台实现；`container.ts` 的 `createPorts(env)` 是唯一装配点；`tasks/` 放与平台无关的后台任务。新增聚合时先加端口方法，再写 D1 适配器，禁止在路由/服务里拼 SQL。
9. LLM 能力统一走 `LlmClient`（`streamTutor` / `completeScore` / provider 管理 / `probeProviders`），provider 配置、Key 加解密、冷却与调用日志都在适配器内。

> （注：部分内容由豆包 AI 生成）