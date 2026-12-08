# ACCEPTANCE · 验收用例（自测 + 交付核对）

> 用法：每完成一个功能，跑对应用例；结果贴到 PR 描述里。
> 约定：`BASE=https://<worker>.workers.dev/api/v1`，`TOKEN` 为管理员或学生 token。

---

## A. 科目代码与资格（阶段 1 必过）

| # | 用例 | 命令 / 操作 | 预期 |
|---|---|---|---|
| A1 | IGCSE 带 tier | `GET /subjects?code=0580` | `qualification=IGCSE`，`tier` 有 Core/Extended，`papers` 4 卷 |
| A2 | IGCSE 无 tier | `GET /subjects?code=0495` | `tier=null`，P1/P2 权重 54/46 |
| A3 | 语言科无 tier | `GET /subjects?code=0511` | `tier=null`，`grading_mode=rubric`（口语） |
| A4 | 8 科全部命中 | 依次查 0580 0625 0610 0620 0606 0460 0495 0511 | 全部 200，`site_section=igcse*` |
| A5 | 不得误判 | `GET /subjects?code=4024` | `qualification=O_LEVEL`，**不是 IGCSE** |
| A6 | A Level 科目 | `GET /subjects?code=9709` | `qualifications=[AS,A2,A_LEVEL]`，`tier=null` |
| A7 | 第二批 6 科 | 9709 9231 9702 9700 9701 9696 | 全部命中，且 `paper_combos` 非空 |
| A8 | AS 单独建卷 | `POST /exams {code:9709, qualification:"AS"}` | 200，卷组合为 P1+P2/P4/P5 之一 |
| A9 | A2 独立被拒 | `POST /exams {code:9709, qualification:"A2"}` | `400 VALIDATION_FAIL` |
| A10 | 非法卷组被拒 | 9709 AS 提交 `P1+P3` | `400`，提示组合非法 |
| A11 | 卷内选题校验 | 0460 P1 只给 1 道题（需覆盖 3 个 section） | `400`，提示 section 未覆盖 |
| A12 | 先修关系（数学） | `GET /subjects?code=9231` | `prerequisites` 含 `9709`；前端详情卡显示「先修建议 · 9709」 |
| A13 | 先修关系（生物） | `GET /subjects?code=9700` | `prerequisites` 含 `0610`；前端详情卡显示「先修建议 · 0610」 |

---

## B. 题库与判分

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| B1 | 缺得分点拒收 | `POST /questions` 无 `mark_scheme` | `422` |
| B2 | rubric 题可入库 | `POST /questions {grading_mode:"rubric", rubric_key:"0511_speaking"}` | 200，不要求 mark_scheme |
| B3 | 客观题判分 | 提交全对答案 | `score=max_score` |
| B4 | 部分得分 | 结构化题仅命中 2/4 得分点 | `marks_gained=2`，`marks_max=4` |

---

## C. LLM 多组与降级

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| C1 | 新增自备组 | `POST /admin/llm/providers`（2 组，priority 1/2） | 200，key 返回为掩码 |
| C2 | 健康检查 | `GET /admin/llm/health` | 返回各组 ok/cooling/error |
| C3 | 主组失效自动切换 | 把 priority=1 的 key 改错，调 `/ai/tutor` | 走 priority=2；日志记录 error_code |
| C4 | 全部自备失效 + 降级开关关 | `LLM_ALLOW_3P_FALLBACK=false` | 返回"AI 暂不可用"，**不外发学生数据** |
| C5 | 全部自备失效 + 开关开 | 开关 true | 走 Workers AI，仍返回答案 |
| C6 | 弱模型禁止评分 | 仅剩 `capability=weak` 的 provider | `/ai/draft-score` 返回 `AI_SCORE_UNAVAILABLE` |
| C7 | 熔断恢复 | 冷却 30 分钟后重新调用 | 自动回主组 |

---

## D. 真题手动抓取

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| D1 | 未勾选合规 | `POST /papers/fetch` 不带 `compliance_confirm` | `400`，不发起请求 |
| D2 | 正常抓取 | 勾选 + 提供 URL | 200，`paper_fetch_jobs` 有记录，R2 有文件，`status=fetched` |
| D3 | 无批量入口 | 尝试提交 10 个 URL 一次 | `400`，或仅支持单条 |
| D4 | 学生不可访问 | 学生 token 调 `GET /papers/:id/file` | `403` |
| D5 | 一键删除 | `DELETE /papers/:id` | 200，R2 文件与草稿一并删除 |

---

## E. 划词释义与发音（重点：mp3 优先）

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| E1 | 有 mp3 时优先生效 | 某词条 `audio_r2_key` 非空 | 点击播放 **mp3**，`SpeechSynthesis` 不被调用（可用 devtools 断点验证） |
| E2 | 无 mp3 自动降级 | 将 `audio_r2_key` 置空 | 播放 Web Speech，`voice.lang=en-GB` |
| E3 | mp3 404 降级 | 音频地址返回 404 | 500ms 内回退 Web Speech，**不报错** |
| E4 | 不叠音 | 连点 3 个不同词 | 前一音频被 `stop()`，只响最后一个 |
| E5 | 仅术语高亮 | 打开长题干页 | 只有词汇表内术语可点，普通词无高亮 |
| E6 | 中文不划词 | 中文段落 | 无可点击高亮 |
| E7 | Tooltip 内容 | 点击术语 | 显示 word / IPA / 中英释义 / 发音按钮 / 加入生词本 |
| E8 | 关闭交互 | 点空白或按 ESC | 浮窗关闭 |
| E9 | 无音频不阻塞 | 词条 `audio_status=none` | 文字立即展示，按钮置灰或隐藏 |

---

## F. 复习与报告

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| F1 | 错题自动入库 | 答错提交 | `error_records` 新增，`due_at` 由 fsrs 计算 |
| F2 | 到期计算 | Cron 跑一次 | 今日到期列表正确，无重复 |
| F3 | 按 LO 统计 | 模考报告 | 每个 LO 的得分/满分/失分率 |
| F4 | 报告导出 | `GET /attempts/:id/report.pdf` | 200，浏览器端生成，含中英对照 |
| F5 | 无 IM 推送 | 全局搜索 | 不存在 webhook/机器人调用 |

---

## G. Cloudflare 合规性

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| G1 | Worker 不跑重计算 | 查看 `apps/api` 依赖 | 无 pdf 解析 / OCR / 图像库 |
| G2 | 大文件走 R2 | 上传 5MB PDF | 200，R2 有对象，D1 只存 key |
| G3 | FTS 可用 | `RAG_MODE=fts` 调 `/ai/tutor` | 返回引用片段，无 embedding 调用 |
| G4 | 模式切换 | cloud → fts → off | 无需重启，行为随之改变 |
| G5 | AI 全挂兜底 | 关掉全部 provider | 题库/练习/模考/复习/词汇仍可用 |

---

## H. 版本与隔离

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| H1 | 多版本共存 | 0580 同时存在 2025–2027 与 2028–2030 | 可按 `exam_year` 选择，互不覆盖 |
| H2 | 版本隔离 | 旧版本题不得出现在新版本模考 | 组卷过滤生效 |

---

## P. 阶段 3 · AS 独立认证与 A Level 依赖

> 全部已进 `scripts/acceptance.mjs`（P3-01 ~ P3-07），`node scripts/acceptance.mjs` 一次跑完。

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| P3-01 | AS 出成绩单 | AS 模考提交后 `POST /attempts/:id/result` | `201`，`percentage` 按 `marks_gained / SUM(marks_max)`；`grading_scales` 未配分数线时 `grade=null`、`band_configured=false` |
| P3-02 | 成绩单幂等 | 对同一 attempt 再次 `POST /attempts/:id/result` | `201`，返回同一 `result.id`，不覆盖快照 |
| P3-03 | A Level 缺 AS 成绩 | 学生 `POST /attempts`（A_LEVEL，同科目无 AS 结果） | `400 AS_RESULT_REQUIRED` |
| P3-04 | carry_forward 放行 | 先 `POST /me/carry-forward`，再带 `carry_forward_id` 作答 | `201`，`attempt.as_dependency.source=carry_forward` |
| P3-05 | carry_forward 过期 | 登记 `expires_at` 已过期的记录后作答 | `400 CARRY_FORWARD_INVALID` |
| P3-06 | 已有 AS 成绩放行 | 同科目先签发 AS 成绩单，再开始 A_LEVEL | `201`，`as_dependency.source=as_result` |
| P3-07 | 成绩单列表 | `GET /me/results?qualification=AS` | 返回本人成绩单列表 |
| P3-08 | 非 AS 不出单 | 对 A_LEVEL/A2 作答调用 `POST /attempts/:id/result` | `400 VALIDATION_FAIL`（提示只有 AS 可出独立成绩单） |
| P3-09 | A2 独立仍被拒 | `POST /exams {code:9709, qualification:"A2"}` | `400 VALIDATION_FAIL`（沿用 A9） |
| P3-10 | 未提交不出单 | 对未提交的 AS 作答签发 | `409 CONFLICT` |

> 当前自动化截止 P3-07；P3-08 ~ P3-10 为人工核对项（同样已在本次实现中验证）。

---

## P4. 阶段 4 · TTS 音频批量生成

> 全部已进 `scripts/acceptance.mjs`（P4-01 ~ P4-08），`node scripts/acceptance.mjs` 一次跑完。
> 真实合成链路（P4-09 ~ P4-11）需接入真实 TTS provider 后在集成环境手工验证。

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| P4-01 | 未登录触发批量 → 401 | `POST /admin/tts/vocab/batch`（无 cookie） | `401` |
| P4-02 | 学生触发批量 → 403 | `POST /admin/tts/vocab/batch`（student） | `403` |
| P4-03 | 无可用 TTS provider → 503 | admin 触发（本地 dev 未配置真实 provider） | `503 TTS_UNAVAILABLE`；预检拦在 claim 之前，词汇 `audio_status` 不变（不误标 failed） |
| P4-04 | limit 超范围 → 400 | `{ limit: 100 }` | `400 VALIDATION_FAIL` |
| P4-05 | 学生查 stats → 403 | `GET /admin/tts/stats`（student） | `403` |
| P4-06 | admin 查 stats → 200 | `GET /admin/tts/stats`（admin） | `200`，含 `status_counts` 对象 |
| P4-07 | 学生重试 → 403 | `POST /admin/tts/vocab/:id/retry`（student） | `403` |
| P4-08 | 不存在词汇重试 → 404 | `POST /admin/tts/vocab/v_not_exists/retry`（admin） | `404 NOT_FOUND` |
| P4-09 | 批量生成成功流转（集成） | 配置真实 TTS provider → admin 触发 batch | `200`，`generated>0`；词汇 `audio_status=ready`；R2 对象 `audio/vocab/{id}.mp3` 存在；`GET /vocab/:id/audio` 回源 `audio/mpeg` |
| P4-10 | 幂等跳过（集成） | 对已 ready 词汇重复触发 batch | 不重复 claim（claim 只挑 `none`），`queued=0` |
| P4-11 | 失败重试（集成） | 词汇 `audio_status=failed` → `POST /admin/tts/vocab/:id/retry` | `200`，状态回到 `none`；再次 batch 可重新生成 |

> 当前自动化截止 P4-08；P4-09 ~ P4-11 需真实 TTS provider 接入后在集成环境验证。

---

## P4-CW. 阶段 4 · command word 专项

> 全部已进 `scripts/acceptance.mjs`（P4-CW-01 ~ P4-CW-13），`node scripts/acceptance.mjs` 一次跑完。
> 词条内容 `source=general` 表示通用学科释义（非剑桥官方原文），后台可经 `PUT /admin/command-words/:key` 改写为 `custom`/`official`。

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| P4-CW-01 | 未登录查词表 | `GET /command-words`（无 cookie） | `401` |
| P4-CW-02 | 学生查词表 | `GET /command-words`（student） | `200`，10 个词条，`source=general`，含中英文答题要求 |
| P4-CW-03 | 单词详情 | `GET /command-words/explain` | `200`，`word.key=explain`，`questions` 为数组 |
| P4-CW-04 | 未登记单词 | `GET /command-words/not-a-command-word` | `404 NOT_FOUND` |
| P4-CW-05 | 学生改写词条 | `PUT /admin/command-words/explain`（student） | `403` |
| P4-CW-06 | admin 改写词条 | `PUT /admin/command-words/state` 改 `word_zh` + `source` | `200`，返回新值；再改回原文同样 `200` |
| P4-CW-07 | 造题自动识别 | `POST /questions`，题干以 `Explain` 开头 | `201`，`question.command_word=explain` |
| P4-CW-08 | 人工校正 | `PATCH /admin/questions/:id/command-word {command_word:"describe"}` | `200`，回读 `describe` |
| P4-CW-09 | 学生校正 | 同上传 student 身份 | `403` |
| P4-CW-10 | 未登记 key | `PATCH ... {command_word:"outline"}` | `400 VALIDATION_FAIL` |
| P4-CW-11 | 本人统计 | `GET /me/command-words/stats` | `200`，`stats` 为数组（含 `accuracy`） |
| P4-CW-12 | 按错因筛错题 | `GET /errors?error_tag=misread_command_word` | `200`，返回项均含该 tag |
| P4-CW-13 | 无效 error_tag | `GET /errors?error_tag=nope` | `400` |

**识别规则**：只按题干首词匹配已登记词条（自动跳过 `1.` / `(b)` 等序号前缀），命中不了返回 `null`，不做跨词猜测（如 `Using the data, calculate ...` 不会被识别为 `calculate`）。

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| P4-CW-14 | 前端页面渲染 | 浏览器打开 `/command-words` 并登录 | 显示「共 10 个 command word」，Describe/Explain 等词卡含中英文答题要求；点「查看题目」可展开该词下题目区（人工核对项，2026-12-08 已实测通过） |

---

## P4-OCR. 阶段 4 · OCR 图片导入

> 纯浏览器端能力（tesseract.js 从 CDN 动态加载，仅 `eng` 语言包），Worker 不参与识别，因此不进军 `scripts/acceptance.mjs`，全部为人工核对项。

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| P4-OCR-01 | 图片识别并预填 | 管理后台「导入」标签 → 「图片 OCR」选一张含英文题干的图片 | 出现「识别中：…」进度；完成后提示「OCR 完成（置信度 …%），已填入文本框」，文本域出现对应英文（人工核对项，2026-12-08 实测置信度 95%，文本 `Explain why the resistance of a wire increases…` 正确） |
| P4-OCR-02 | 不写库、需人工确认 | OCR 完成后不点解析，直接刷新 | 库中无新草稿；只有点「解析」才走 `/import/text` 生成 `pending` 草稿 |
| P4-OCR-03 | 断网降级 | 断网后再次选图 | 提示「无法从 CDN 加载 OCR 引擎，请检查网络后重试」，页面不崩溃、不影响粘贴文本导入 |
| P4-OCR-04 | 仅管理后台入口 | 学生身份访问 | 无 OCR 入口（导入页本身仅管理员可见） |

> （注：部分内容由豆包 AI 生成）

---

## P4-GR. 阶段 4 · 等级预估分数线录入

> 全部已进 `scripts/acceptance.mjs`（P4-GR-01 ~ P4-GR-11），`node scripts/acceptance.mjs` 一次跑完。
> 核心原则：**无匹配分数线时返回空数组，不补默认值，由前端降级只展示得分率，绝不臆造等级**。
> 阈值两种口径均支持：`min_marks`（原始分，需同时提供 `max_marks`）优先；缺 `max_marks` 时回退 `min_percent`（得分率）。

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| P4-GR-01 | 未登录查分数线 | `GET /grade-boundaries?subject_code=0580`（无 cookie） | `401` |
| P4-GR-02 | 无匹配分数线 → 空数组 | `GET /grade-boundaries?subject_code=0580&exam_series=2026-05&component=P1`（该组合无数据） | `200`，`boundaries=[]`，**不补默认值** |
| P4-GR-03 | 学生录入 → 403 | `PUT /admin/grade-boundaries`（student） | `403` |
| P4-GR-04 | admin 录入 → 200 | `PUT /admin/grade-boundaries`，body 含 2 个档位 | `200`，`inserted=2` |
| P4-GR-05 | 重复录入幂等替换 | 同一组合再录一次，然后 `GET /grade-boundaries` | `200`，`boundaries.length=2`（先删后插，不累积） |
| P4-GR-06 | 未登记科目 → 404 | `PUT /admin/grade-boundaries`，`subject_code=9999` | `404 NOT_FOUND` |
| P4-GR-07 | 非法 exam_series → 400 | `PUT ...`，`exam_series=2026年5月` | `400 VALIDATION_FAIL` |
| P4-GR-08 | 档位缺阈值 → 400 | `PUT ...`，`bands=[{grade:"A"}]`（缺 `min_marks` 与 `min_percent`） | `400 VALIDATION_FAIL` |
| P4-GR-09 | admin 删除组合 → 200 | `DELETE /admin/grade-boundaries?subject_code=0580&exam_series=2026-05&component=P1` | `200`，`removed=2` |
| P4-GR-10 | 学生删除 → 403 | 同上传 student 身份 | `403` |
| P4-GR-11 | 删除缺参数 → 400 | `DELETE /admin/grade-boundaries?subject_code=0580`（缺 `exam_series`/`component`） | `400 VALIDATION_FAIL` |

**换算规则**（`services/gradeEstimate.ts` · 8 个单测全覆盖）：

1. 原始分优先：档位有 `min_marks` 且知道 `max_marks` 时，按 `min_marks` 从高到低匹配；
2. 否则回退得分率：档位仅有 `min_percent` 时按百分比匹配；
3. 有档位但缺可用阈值 → 返回 `{grade:null, reason:'NO_USABLE_BAND'}`，不臆造；
4. 完全无数据 → 返回 `{grade:null, reason:'NO_BOUNDARIES'}`，由前端降级展示得分率。

| # | 用例 | 操作 | 预期 |
|---|---|---|---|
| P4-GR-12 | 换算逻辑（单测） | `npm test -- --run` | `tests/gradeEstimate.spec.ts` 8 个用例全过：原始分优先 / 低于所有阈值取最低档 / 无原始分回退得分率 / 原始分与得分率同时存在时优先原始分 / 无分数线返回 `NO_BOUNDARIES` / 缺可用阈值返回 `NO_USABLE_BAND` / 缺 `max_marks` 回退得分率 / 满分非法时 `toPercent=null` |