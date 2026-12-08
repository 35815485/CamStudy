-- 0008：command word 专项（阶段 4 · P4-B）
--
-- 1) command_words：command word 词表与答题要求，后台可改；
--    source='general' 表示通用学科释义（非剑桥官方原文），'custom' 为人工录入。
-- 2) questions.command_word：每题的 command word（加列存储，便于统计与筛选）。
-- 3) 回填：按题干开头匹配已登记词条，不臆造无法判断的题目。

CREATE TABLE IF NOT EXISTS command_words (
  key TEXT PRIMARY KEY,
  word_en TEXT NOT NULL,
  word_zh TEXT NOT NULL,
  requirement_en TEXT NOT NULL,
  requirement_zh TEXT NOT NULL,
  -- 常见分值提示；留空表示未录入，不臆造
  marks_hint TEXT,
  -- general: 通用学科释义；custom: 人工录入/改写；official: 官方原文
  source TEXT NOT NULL DEFAULT 'general' CHECK (source IN ('general', 'custom', 'official')),
  sort_order INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_command_words_order ON command_words (enabled, sort_order);

-- 通用释义，不冒充剑桥官方原文；后台可逐条改写（source 改 custom/official）
INSERT OR IGNORE INTO command_words
  (key, word_en, word_zh, requirement_en, requirement_zh, source, sort_order) VALUES
  ('describe', 'Describe', '描述',
   'State the key features or main points. Reasons are not required unless the question also asks for them.',
   '说出主要特征或要点。除非题目同时要求，否则不需要解释原因。', 'general', 10),
  ('explain', 'Explain', '解释',
   'Give reasons, causes or a mechanism for how or why something happens.',
   '说明“为什么”或“如何发生”，必须给出原因、成因或机制。', 'general', 20),
  ('evaluate', 'Evaluate', '评价',
   'Weigh strengths and weaknesses (or both sides) using evidence, then reach a judgement.',
   '用证据权衡优缺点（或正反两面），并给出明确结论。', 'general', 30),
  ('calculate', 'Calculate', '计算',
   'Work out a numerical answer. Show the working and include units where appropriate.',
   '求出数值结果，写出计算步骤，并在需要时写明单位。', 'general', 40),
  ('state', 'State', '指出',
   'Give a short answer. No explanation is required.',
   '直接给出简短答案，不需要说明理由。', 'general', 50),
  ('define', 'Define', '定义',
   'Give the exact meaning of a term.',
   '给出术语的准确定义。', 'general', 60),
  ('suggest', 'Suggest', '提出',
   'Apply your knowledge to a new situation and propose a possible answer or reason.',
   '把所学知识应用到新情境，提出一个可能的答案或原因。', 'general', 70),
  ('deduce', 'Deduce', '推断',
   'Reach a conclusion from the information given in the question or figure.',
   '根据题目或图表已给的信息得出结论。', 'general', 80),
  ('compare', 'Compare', '比较',
   'State both similarities and differences.',
   '同时指出相同点与不同点。', 'general', 90),
  ('give', 'Give', '写出',
   'Write down a short answer, often a single word, value or example.',
   '写出简短答案，通常是一个词、一个数值或一个例子。', 'general', 100);

-- ---------- questions 增加 command_word 列 ----------
ALTER TABLE questions ADD COLUMN command_word TEXT;
CREATE INDEX IF NOT EXISTS idx_questions_command_word ON questions (command_word);

-- ---------- 存量题回填（只匹配题干开头的词，命中不了的保持 NULL） ----------
UPDATE questions SET command_word = 'describe'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'describe'
  OR LOWER(TRIM(stem_en)) LIKE 'describe %'
  OR LOWER(TRIM(stem_en)) LIKE 'describe:%'
);

UPDATE questions SET command_word = 'explain'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'explain'
  OR LOWER(TRIM(stem_en)) LIKE 'explain %'
  OR LOWER(TRIM(stem_en)) LIKE 'explain:%'
);

UPDATE questions SET command_word = 'evaluate'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'evaluate'
  OR LOWER(TRIM(stem_en)) LIKE 'evaluate %'
  OR LOWER(TRIM(stem_en)) LIKE 'evaluate:%'
);

UPDATE questions SET command_word = 'calculate'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'calculate'
  OR LOWER(TRIM(stem_en)) LIKE 'calculate %'
  OR LOWER(TRIM(stem_en)) LIKE 'calculate:%'
);

UPDATE questions SET command_word = 'state'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'state'
  OR LOWER(TRIM(stem_en)) LIKE 'state %'
  OR LOWER(TRIM(stem_en)) LIKE 'state:%'
);

UPDATE questions SET command_word = 'define'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'define'
  OR LOWER(TRIM(stem_en)) LIKE 'define %'
  OR LOWER(TRIM(stem_en)) LIKE 'define:%'
);

UPDATE questions SET command_word = 'suggest'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'suggest'
  OR LOWER(TRIM(stem_en)) LIKE 'suggest %'
  OR LOWER(TRIM(stem_en)) LIKE 'suggest:%'
);

UPDATE questions SET command_word = 'deduce'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'deduce'
  OR LOWER(TRIM(stem_en)) LIKE 'deduce %'
  OR LOWER(TRIM(stem_en)) LIKE 'deduce:%'
);

UPDATE questions SET command_word = 'compare'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'compare'
  OR LOWER(TRIM(stem_en)) LIKE 'compare %'
  OR LOWER(TRIM(stem_en)) LIKE 'compare:%'
);

UPDATE questions SET command_word = 'give'
WHERE command_word IS NULL AND (
  LOWER(TRIM(stem_en)) = 'give'
  OR LOWER(TRIM(stem_en)) LIKE 'give %'
  OR LOWER(TRIM(stem_en)) LIKE 'give:%'
);
