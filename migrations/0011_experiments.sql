-- Stage 5 · P5-EX 实验技能专项
-- DDL 两个表：experiments（实验录入）+ experiment_scores（学生打分记录）

CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  paper_id TEXT,                                  -- 可选：关联 subject_papers.id（物理 P5/P6）
  title_en TEXT NOT NULL,
  title_zh TEXT NOT NULL,
  description_en TEXT,
  description_zh TEXT,
  steps TEXT NOT NULL,                            -- JSON Array: [{ step_no, title_en, title_zh, detail_en, detail_zh, equipment_en, equipment_zh }]
  rubric TEXT NOT NULL,                           -- JSON Array: [{ skill_en, skill_zh, max_marks, descriptors_en:[...], descriptors_zh:[...] }]
  total_marks INTEGER NOT NULL DEFAULT 20,
  duration_min INTEGER,
  learning_objective TEXT,                        -- 可选关联 LO
  status TEXT NOT NULL DEFAULT 'draft',           -- draft / published
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
  FOREIGN KEY (paper_id) REFERENCES subject_papers(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_experiments_subject ON experiments(subject_id);
CREATE INDEX IF NOT EXISTS idx_experiments_paper ON experiments(paper_id);
CREATE INDEX IF NOT EXISTS idx_experiments_status ON experiments(status);

CREATE TABLE IF NOT EXISTS experiment_scores (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  grade_json TEXT NOT NULL,                       -- JSON Array: [{ rubric_index, skill, max_marks, awarded, descriptor_key, note }]
  total_marks INTEGER NOT NULL,
  max_marks INTEGER NOT NULL,
  notes TEXT,
  graded_by TEXT,                                 -- admin user id
  graded_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(experiment_id, student_id, graded_at),  -- 同一实验同一学生允许多次打分（取最新）
  FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (graded_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_exp_scores_exp ON experiment_scores(experiment_id);
CREATE INDEX IF NOT EXISTS idx_exp_scores_student ON experiment_scores(student_id);

-- 种子：物理 0625 经典实验（admin 可覆盖更新）
INSERT OR IGNORE INTO experiments (id, subject_id, paper_id, title_en, title_zh, description_en, description_zh, steps, rubric, total_marks, duration_min, status)
VALUES (
  'exp_0625_pendulum',
  's_0625',
  'p_0625_P5',
  'Simple Pendulum: Finding g',
  '单摆测重力加速度',
  'Investigate the relationship between length and period of a simple pendulum, and use the gradient of a l-T² graph to determine g.',
  '探究单摆长度与周期的关系，利用 l-T² 图像斜率求重力加速度 g。',
  '[{"step_no":1,"title_en":"Set up the apparatus","title_zh":"搭建装置","detail_en":"Clamp a string of length about 1.5 m to a stand with a small metal bob at the end.","detail_zh":"将约 1.5 m 长的细绳一端固定在铁架台上，另一端系一小金属摆球。","equipment_en":"stand, string, metal bob, clamp","equipment_zh":"铁架台、细绳、金属摆球、夹子"},{"step_no":2,"title_en":"Measure l and T for 6 lengths","title_zh":"测 6 组 l 和 T","detail_en":"For each of 6 lengths (e.g. 0.30, 0.50, 0.70, 0.90, 1.10, 1.30 m), measure the time for 20 complete oscillations and find T.","detail_zh":"对 6 个不同长度（如 0.30、0.50、0.70、0.90、1.10、1.30 m），分别测 20 次完整摆动的时间，计算周期 T。","equipment_en":"metre rule, stopwatch","equipment_zh":"米尺、秒表"},{"step_no":3,"title_en":"Plot l vs T² graph","title_zh":"画 l-T² 图像","detail_en":"Plot l on the y-axis and T² on the x-axis. Draw a best-fit straight line through the origin.","detail_zh":"以 l 为纵轴、T² 为横轴画图，过原点画最佳拟合直线。","equipment_en":"graph paper","equipment_zh":"坐标纸"},{"step_no":4,"title_en":"Calculate g from gradient","title_zh":"由斜率求 g","detail_en":"From T = 2π√(l/g), rearrange to l = (g/4π²)T². Hence g = 4π² × gradient of l-T² graph.","detail_zh":"由 T = 2π√(l/g) 变形得 l = (g/4π²)T²，因此 g = 4π² × l-T² 图像斜率。","equipment_en":"calculator","equipment_zh":"计算器"}]',
  '[{"skill_en":"Planning","skill_zh":"实验设计","max_marks":4,"descriptors_en":["Inappropriate method","Method with significant limitations","Reasonable method with minor limitations","Excellent method with no significant limitations"],"descriptors_zh":["方法不恰当","方法有明显局限","方法合理、局限轻微","方法优秀、无明显局限"]},{"skill_en":"Observing and Measuring","skill_zh":"观察与测量","max_marks":4,"descriptors_en":["Little or no measurement","Some measurements but poor accuracy","Adequate measurements with reasonable accuracy","Accurate measurements recorded carefully"],"descriptors_zh":["几乎无测量","有测量但精度差","测量充分、精度一般","测量准确、记录细致"]},{"skill_en":"Analyzing","skill_zh":"分析","max_marks":4,"descriptors_en":["Graph incorrect / no graph","Graph attempted but poorly drawn","Graph correct with reasonable line","Correct graph with accurate best-fit line"],"descriptors_zh":["图不正确或未画","尝试画图但较差","图正确、拟合线合理","图正确、拟合线准确"]},{"skill_en":"Evaluating","skill_zh":"评估","max_marks":4,"descriptors_en":["No evaluation","Some evaluation but superficial","Reasonable evaluation with limitations","Thorough evaluation including error analysis"],"descriptors_zh":["无评估","有评估但表面化","评估合理、局限明确","评估深入、含误差分析"]},{"skill_en":"Communicating","skill_zh":"表达","max_marks":4,"descriptors_en":["Poor presentation","Adequate presentation","Good presentation","Excellent clear presentation"],"descriptors_zh":["呈现差","呈现一般","呈现良好","呈现优秀、清晰"]}]',
  20,
  45,
  'published'
);
