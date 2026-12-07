-- CamStudy · 阶段 1 基础数据（14 科 + 4024 索引、试卷结构、卷组规则、大纲骨架、原创样例题）
-- 全部 INSERT OR IGNORE，可重复执行。
-- 版权说明：以下例题与讲解均为原创示例（非剑桥真题），一律 status='pending'，审核通过后才对学生可见。

-- ---------- 等级标尺：三套彼此隔离（doc 未给出分数线，min_percent 留空） ----------
INSERT OR IGNORE INTO grading_scales (key, qualification, bands_json) VALUES
  ('igcse_a_star_g', 'IGCSE', '[{"grade":"A*","min_percent":null},{"grade":"A","min_percent":null},{"grade":"B","min_percent":null},{"grade":"C","min_percent":null},{"grade":"D","min_percent":null},{"grade":"E","min_percent":null},{"grade":"F","min_percent":null},{"grade":"G","min_percent":null}]'),
  ('as_a_e', 'AS', '[{"grade":"a","min_percent":null},{"grade":"b","min_percent":null},{"grade":"c","min_percent":null},{"grade":"d","min_percent":null},{"grade":"e","min_percent":null}]'),
  ('a_level_a_star_e', 'A_LEVEL', '[{"grade":"A*","min_percent":null},{"grade":"A","min_percent":null},{"grade":"B","min_percent":null},{"grade":"C","min_percent":null},{"grade":"D","min_percent":null},{"grade":"E","min_percent":null}]');

-- ---------- 科目代码索引（15 条：8 首批 + 4024 O Level + 6 门 AS/A Level） ----------
INSERT OR IGNORE INTO subject_codes (code, site_section, title_en, title_zh, qualifications_json, has_tier, grading_scale, syllabus_versions_json, status) VALUES
  ('0580', 'igcse', 'Mathematics', '数学', '["IGCSE"]', 1, 'igcse_a_star_g', '["2025-2027","2028-2030"]', 'indexed'),
  ('0625', 'igcse', 'Physics', '物理', '["IGCSE"]', 1, 'igcse_a_star_g', '["2025-2027"]', 'indexed'),
  ('0610', 'igcse', 'Biology', '生物', '["IGCSE"]', 1, 'igcse_a_star_g', '["2025-2027"]', 'indexed'),
  ('0620', 'igcse', 'Chemistry', '化学', '["IGCSE"]', 1, 'igcse_a_star_g', '["2025-2027"]', 'indexed'),
  ('0606', 'igcse', 'Additional Mathematics', '附加数学', '["IGCSE"]', 0, 'igcse_a_star_g', '["2025-2027"]', 'indexed'),
  ('0460', 'igcse', 'Geography', '地理', '["IGCSE"]', 0, 'igcse_a_star_g', '["2025-2027"]', 'indexed'),
  ('0495', 'igcse', 'Sociology', '社会学', '["IGCSE"]', 0, 'igcse_a_star_g', '["2025-2027"]', 'indexed'),
  ('0511', 'igcse', 'English as a Second Language (Count-in Speaking)', '英语作为第二语言（口语计入）', '["IGCSE"]', 0, 'igcse_a_star_g', '["2025-2027"]', 'indexed'),
  ('4024', 'o_level', 'Mathematics (O Level)', '数学（O Level）', '["O_LEVEL"]', 0, NULL, '["2025-2027"]', 'indexed'),
  ('9709', 'as_a_level', 'Mathematics', '数学', '["AS","A2","A_LEVEL"]', 0, 'mixed', '["2026-2028"]', 'indexed'),
  ('9231', 'as_a_level', 'Further Mathematics', '进阶数学', '["AS","A2","A_LEVEL"]', 0, 'mixed', '["2026-2028"]', 'indexed'),
  ('9702', 'as_a_level', 'Physics', '物理', '["AS","A2","A_LEVEL"]', 0, 'mixed', '["2026-2028"]', 'indexed'),
  ('9700', 'as_a_level', 'Biology', '生物', '["AS","A2","A_LEVEL"]', 0, 'mixed', '["2026-2028"]', 'indexed'),
  ('9701', 'as_a_level', 'Chemistry', '化学', '["AS","A2","A_LEVEL"]', 0, 'mixed', '["2026-2028"]', 'indexed'),
  ('9696', 'as_a_level', 'Geography', '地理', '["AS","A2","A_LEVEL"]', 0, 'mixed', '["2026-2028"]', 'indexed');

INSERT OR IGNORE INTO subjects (id, code, code_family, name_en, name_zh, qualification_set_json, has_tier, grading_scale, status) VALUES
  ('s_0580', '0580', '0580', 'Mathematics', '数学', '["IGCSE"]', 1, 'igcse_a_star_g', 'active'),
  ('s_0625', '0625', '0625', 'Physics', '物理', '["IGCSE"]', 1, 'igcse_a_star_g', 'active'),
  ('s_0610', '0610', '0610', 'Biology', '生物', '["IGCSE"]', 1, 'igcse_a_star_g', 'active'),
  ('s_0620', '0620', '0620', 'Chemistry', '化学', '["IGCSE"]', 1, 'igcse_a_star_g', 'active'),
  ('s_0606', '0606', '0606', 'Additional Mathematics', '附加数学', '["IGCSE"]', 0, 'igcse_a_star_g', 'active'),
  ('s_0460', '0460', '0460', 'Geography', '地理', '["IGCSE"]', 0, 'igcse_a_star_g', 'active'),
  ('s_0495', '0495', '0495', 'Sociology', '社会学', '["IGCSE"]', 0, 'igcse_a_star_g', 'active'),
  ('s_0511', '0511', '0511', 'English as a Second Language (Count-in Speaking)', '英语作为第二语言（口语计入）', '["IGCSE"]', 0, 'igcse_a_star_g', 'active'),
  ('s_4024', '4024', '4024', 'Mathematics (O Level)', '数学（O Level）', '["O_LEVEL"]', 0, NULL, 'active'),
  ('s_9709', '9709', '9709', 'Mathematics', '数学', '["AS","A2","A_LEVEL"]', 0, 'mixed', 'active'),
  ('s_9231', '9231', '9231', 'Further Mathematics', '进阶数学', '["AS","A2","A_LEVEL"]', 0, 'mixed', 'active'),
  ('s_9702', '9702', '9702', 'Physics', '物理', '["AS","A2","A_LEVEL"]', 0, 'mixed', 'active'),
  ('s_9700', '9700', '9700', 'Biology', '生物', '["AS","A2","A_LEVEL"]', 0, 'mixed', 'active'),
  ('s_9701', '9701', '9701', 'Chemistry', '化学', '["AS","A2","A_LEVEL"]', 0, 'mixed', 'active'),
  ('s_9696', '9696', '9696', 'Geography', '地理', '["AS","A2","A_LEVEL"]', 0, 'mixed', 'active');

-- ---------- 大纲版本（0580 两个版本共存，用于版本隔离验收 H1） ----------
INSERT OR IGNORE INTO syllabus_versions (id, subject_id, version, exam_years_json, valid_from, valid_to) VALUES
  ('sv_0580_2025_2027', 's_0580', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_0580_2028_2030', 's_0580', '2028-2030', '["2028","2029","2030"]', '2027-09-01', '2030-08-31'),
  ('sv_0625_2025_2027', 's_0625', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_0610_2025_2027', 's_0610', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_0620_2025_2027', 's_0620', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_0606_2025_2027', 's_0606', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_0460_2025_2027', 's_0460', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_0495_2025_2027', 's_0495', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_0511_2025_2027', 's_0511', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_4024_2025_2027', 's_4024', '2025-2027', '["2025","2026","2027"]', '2025-09-01', '2027-08-31'),
  ('sv_9709_2026_2028', 's_9709', '2026-2028', '["2026","2027","2028"]', '2026-09-01', '2028-08-31'),
  ('sv_9231_2026_2028', 's_9231', '2026-2028', '["2026","2027","2028"]', '2026-09-01', '2028-08-31'),
  ('sv_9702_2026_2028', 's_9702', '2026-2028', '["2026","2027","2028"]', '2026-09-01', '2028-08-31'),
  ('sv_9700_2026_2028', 's_9700', '2026-2028', '["2026","2027","2028"]', '2026-09-01', '2028-08-31'),
  ('sv_9701_2026_2028', 's_9701', '2026-2028', '["2026","2027","2028"]', '2026-09-01', '2028-08-31'),
  ('sv_9696_2026_2028', 's_9696', '2026-2028', '["2026","2027","2028"]', '2026-09-01', '2028-08-31');

-- ---------- 跨科目前置关系（第二阶段学习路径依赖） ----------
INSERT OR IGNORE INTO subject_prerequisites (subject_id, prerequisite_subject_id, kind, note_en, note_zh) VALUES
  ('s_9231', 's_9709', 'assumed', 'Further Mathematics assumes the Pure Mathematics, Mechanics and Statistics content of 9709.', '进阶数学默认已修 9709 的纯数、力学与统计内容。'),
  ('s_9700', 's_0610', 'assumed', 'A Level Biology builds on IGCSE Biology 0610.', 'A Level 生物建立在 IGCSE 生物 0610 之上。'),
  ('s_9701', 's_0620', 'assumed', 'A Level Chemistry builds on IGCSE Chemistry 0620.', 'A Level 化学建立在 IGCSE 化学 0620 之上。'),
  ('s_9702', 's_0625', 'assumed', 'A Level Physics builds on IGCSE Physics 0625.', 'A Level 物理建立在 IGCSE 物理 0625 之上。'),
  ('s_9696', 's_0460', 'assumed', 'A Level Geography builds on IGCSE Geography 0460.', 'A Level 地理建立在 IGCSE 地理 0460 之上。');

-- ---------- 试卷结构 ----------
-- 0580：Core = P1(non-calc 1h30/80) + P3(calc 1h30/80)；Extended = P2(2h/100) + P4(2h/100)
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_0580_P1', 's_0580', 'P1', 'CORE', 90, 80, NULL, 'structured', 0, 'mark_points'),
  ('p_0580_P3', 's_0580', 'P3', 'CORE', 90, 80, NULL, 'structured', 0, 'mark_points'),
  ('p_0580_P2', 's_0580', 'P2', 'EXTENDED', 120, 100, NULL, 'structured', 0, 'mark_points'),
  ('p_0580_P4', 's_0580', 'P4', 'EXTENDED', 120, 100, NULL, 'structured', 0, 'mark_points');

-- 0625 / 0610 / 0620：P1|P2 MCQ 45m/40 + P3|P4 1h15/80 + P5|P6 实验 20%
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_0625_P1', 's_0625', 'P1', NULL, 45, 40, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_0625_P2', 's_0625', 'P2', NULL, 45, 40, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_0625_P3', 's_0625', 'P3', NULL, 75, 80, NULL, 'structured', 0, 'mark_points'),
  ('p_0625_P4', 's_0625', 'P4', NULL, 75, 80, NULL, 'structured', 0, 'mark_points'),
  ('p_0625_P5', 's_0625', 'P5', NULL, 75, 40, 0.2, 'practical', 1, 'mark_points'),
  ('p_0625_P6', 's_0625', 'P6', NULL, 75, 40, 0.2, 'practical', 1, 'mark_points'),
  ('p_0610_P1', 's_0610', 'P1', NULL, 45, 40, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_0610_P2', 's_0610', 'P2', NULL, 45, 40, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_0610_P3', 's_0610', 'P3', NULL, 75, 80, NULL, 'structured', 0, 'mark_points'),
  ('p_0610_P4', 's_0610', 'P4', NULL, 75, 80, NULL, 'structured', 0, 'mark_points'),
  ('p_0610_P5', 's_0610', 'P5', NULL, 75, 40, 0.2, 'practical', 1, 'mark_points'),
  ('p_0610_P6', 's_0610', 'P6', NULL, 75, 40, 0.2, 'practical', 1, 'mark_points'),
  ('p_0620_P1', 's_0620', 'P1', NULL, 45, 40, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_0620_P2', 's_0620', 'P2', NULL, 45, 40, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_0620_P3', 's_0620', 'P3', NULL, 75, 80, NULL, 'structured', 0, 'mark_points'),
  ('p_0620_P4', 's_0620', 'P4', NULL, 75, 80, NULL, 'structured', 0, 'mark_points'),
  ('p_0620_P5', 's_0620', 'P5', NULL, 75, 40, 0.2, 'practical', 1, 'mark_points'),
  ('p_0620_P6', 's_0620', 'P6', NULL, 75, 40, 0.2, 'practical', 1, 'mark_points');

-- 0606：P1 + P2 各 50%
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_0606_P1', 's_0606', 'P1', NULL, 120, 80, 0.5, 'structured', 0, 'mark_points'),
  ('p_0606_P2', 's_0606', 'P2', NULL, 120, 80, 0.5, 'structured', 0, 'mark_points');

-- 0460：P1 地理主题（3 section 各选 1 题 × 25 分）+ P2 地理技能 + C3/P4 coursework（rubric）
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_0460_P1', 's_0460', 'P1', NULL, NULL, 75, NULL, 'structured', 0, 'mark_points'),
  ('p_0460_P2', 's_0460', 'P2', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_0460_C3', 's_0460', 'C3', NULL, NULL, 60, NULL, 'coursework', 0, 'rubric'),
  ('p_0460_P4', 's_0460', 'P4', NULL, NULL, 60, NULL, 'coursework', 0, 'rubric');

-- 0495：P1 2h/80（含 15min 阅读）54% + P2 1h45/70 46%
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_0495_P1', 's_0495', 'P1', NULL, 120, 80, 0.54, 'structured', 0, 'mark_points'),
  ('p_0495_P2', 's_0495', 'P2', NULL, 105, 70, 0.46, 'structured', 0, 'mark_points');

-- 0511：P1 Reading and Writing 50% + P2 Listening 50min/40 25% + P3 Speaking 10-15min/40 25%（rubric）
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_0511_P1', 's_0511', 'P1', NULL, NULL, NULL, 0.5, 'structured', 0, 'mark_points'),
  ('p_0511_P2', 's_0511', 'P2', NULL, 50, 40, 0.25, 'short_answer', 0, 'mark_points'),
  ('p_0511_P3', 's_0511', 'P3', NULL, 15, 40, 0.25, 'speaking', 0, 'rubric');

-- 4024（O Level）：仅索引占位卷结构
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_4024_P1', 's_4024', 'P1', NULL, NULL, NULL, 0.5, 'structured', 0, 'mark_points'),
  ('p_4024_P2', 's_4024', 'P2', NULL, NULL, NULL, 0.5, 'structured', 0, 'mark_points');

-- 9709：P1..P6（AS 与 AL 各卷权重不同，权重写在 paper_combos.weights_json）
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_9709_P1', 's_9709', 'P1', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9709_P2', 's_9709', 'P2', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9709_P3', 's_9709', 'P3', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9709_P4', 's_9709', 'P4', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9709_P5', 's_9709', 'P5', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9709_P6', 's_9709', 'P6', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points');

-- 9231：P1..P4
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_9231_P1', 's_9231', 'P1', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9231_P2', 's_9231', 'P2', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9231_P3', 's_9231', 'P3', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9231_P4', 's_9231', 'P4', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points');

-- 9702 / 9700 / 9701：P1..P5
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_9702_P1', 's_9702', 'P1', NULL, NULL, NULL, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_9702_P2', 's_9702', 'P2', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9702_P3', 's_9702', 'P3', NULL, NULL, NULL, NULL, 'practical', 1, 'mark_points'),
  ('p_9702_P4', 's_9702', 'P4', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9702_P5', 's_9702', 'P5', NULL, NULL, NULL, NULL, 'practical', 1, 'mark_points'),
  ('p_9700_P1', 's_9700', 'P1', NULL, NULL, NULL, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_9700_P2', 's_9700', 'P2', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9700_P3', 's_9700', 'P3', NULL, NULL, NULL, NULL, 'practical', 1, 'mark_points'),
  ('p_9700_P4', 's_9700', 'P4', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9700_P5', 's_9700', 'P5', NULL, NULL, NULL, NULL, 'practical', 1, 'mark_points'),
  ('p_9701_P1', 's_9701', 'P1', NULL, NULL, NULL, NULL, 'multiple_choice', 0, 'mark_points'),
  ('p_9701_P2', 's_9701', 'P2', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9701_P3', 's_9701', 'P3', NULL, NULL, NULL, NULL, 'practical', 1, 'mark_points'),
  ('p_9701_P4', 's_9701', 'P4', NULL, NULL, NULL, NULL, 'structured', 0, 'mark_points'),
  ('p_9701_P5', 's_9701', 'P5', NULL, NULL, NULL, NULL, 'practical', 1, 'mark_points');

-- 9696：P1..P4
INSERT OR IGNORE INTO subject_papers (id, subject_id, paper_type, tier, duration_min, marks, weight, qtype, is_practical, grading_mode) VALUES
  ('p_9696_P1', 's_9696', 'P1', NULL, NULL, NULL, 0.25, 'structured', 0, 'mark_points'),
  ('p_9696_P2', 's_9696', 'P2', NULL, NULL, NULL, 0.25, 'structured', 0, 'mark_points'),
  ('p_9696_P3', 's_9696', 'P3', NULL, NULL, NULL, 0.25, 'structured', 0, 'mark_points'),
  ('p_9696_P4', 's_9696', 'P4', NULL, NULL, NULL, 0.25, 'structured', 0, 'mark_points');

-- ---------- 卷内选题规则 ----------
-- 0460 P1：三个 section 各选 1 题，每题 25 分
INSERT OR IGNORE INTO paper_sections (id, subject_paper_id, section_key, title_en, title_zh, choose_count, question_count, marks_per_q) VALUES
  ('ps_0460_P1_A', 'p_0460_P1', 'A', 'Section A · Physical Geography', 'A 部分 · 自然地理', 1, 3, 25),
  ('ps_0460_P1_B', 'p_0460_P1', 'B', 'Section B · Human Geography', 'B 部分 · 人文地理', 1, 3, 25),
  ('ps_0460_P1_C', 'p_0460_P1', 'C', 'Section C · Skills', 'C 部分 · 地理技能', 1, 3, 25);

-- 0495 P1：必答数据回应题 1 道 + 从 2 道里选 1 道；P2：四选二
INSERT OR IGNORE INTO paper_sections (id, subject_paper_id, section_key, title_en, title_zh, choose_count, question_count, marks_per_q) VALUES
  ('ps_0495_P1_A', 'p_0495_P1', 'A', 'Section A · Data response (compulsory)', 'A 部分 · 数据回应（必答）', 1, 1, NULL),
  ('ps_0495_P1_B', 'p_0495_P1', 'B', 'Section B · Choose one essay', 'B 部分 · 二选一论述', 1, 2, NULL),
  ('ps_0495_P2_A', 'p_0495_P2', 'A', 'Section A · Choose two essays', 'A 部分 · 四选二论述', 2, 4, NULL);

-- 9696 P1：Section A 必答 + Section B 选一（题目数量文档未给，仅校验覆盖）
INSERT OR IGNORE INTO paper_sections (id, subject_paper_id, section_key, title_en, title_zh, choose_count, question_count, marks_per_q) VALUES
  ('ps_9696_P1_A', 'p_9696_P1', 'A', 'Section A · Compulsory', 'A 部分 · 必答', 1, NULL, NULL),
  ('ps_9696_P1_B', 'p_9696_P1', 'B', 'Section B · Choose one', 'B 部分 · 选答一题', 1, NULL, NULL);

-- ---------- 卷组规则（paper_combos） ----------
-- 0580：Core = P1+P3；Extended = P2+P4
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_0580_core', 's_0580', 'IGCSE', '["P1","P3"]', NULL),
  ('pc_0580_ext', 's_0580', 'IGCSE', '["P2","P4"]', NULL);

-- 0625 / 0610 / 0620：(P1 或 P2) + (P3 或 P4) + (P5 或 P6)
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_0625_135', 's_0625', 'IGCSE', '["P1","P3","P5"]', '{"P5":0.2}'),
  ('pc_0625_136', 's_0625', 'IGCSE', '["P1","P3","P6"]', '{"P6":0.2}'),
  ('pc_0625_145', 's_0625', 'IGCSE', '["P1","P4","P5"]', '{"P5":0.2}'),
  ('pc_0625_146', 's_0625', 'IGCSE', '["P1","P4","P6"]', '{"P6":0.2}'),
  ('pc_0625_235', 's_0625', 'IGCSE', '["P2","P3","P5"]', '{"P5":0.2}'),
  ('pc_0625_236', 's_0625', 'IGCSE', '["P2","P3","P6"]', '{"P6":0.2}'),
  ('pc_0625_245', 's_0625', 'IGCSE', '["P2","P4","P5"]', '{"P5":0.2}'),
  ('pc_0625_246', 's_0625', 'IGCSE', '["P2","P4","P6"]', '{"P6":0.2}'),
  ('pc_0610_135', 's_0610', 'IGCSE', '["P1","P3","P5"]', '{"P5":0.2}'),
  ('pc_0610_136', 's_0610', 'IGCSE', '["P1","P3","P6"]', '{"P6":0.2}'),
  ('pc_0610_145', 's_0610', 'IGCSE', '["P1","P4","P5"]', '{"P5":0.2}'),
  ('pc_0610_146', 's_0610', 'IGCSE', '["P1","P4","P6"]', '{"P6":0.2}'),
  ('pc_0610_235', 's_0610', 'IGCSE', '["P2","P3","P5"]', '{"P5":0.2}'),
  ('pc_0610_236', 's_0610', 'IGCSE', '["P2","P3","P6"]', '{"P6":0.2}'),
  ('pc_0610_245', 's_0610', 'IGCSE', '["P2","P4","P5"]', '{"P5":0.2}'),
  ('pc_0610_246', 's_0610', 'IGCSE', '["P2","P4","P6"]', '{"P6":0.2}'),
  ('pc_0620_135', 's_0620', 'IGCSE', '["P1","P3","P5"]', '{"P5":0.2}'),
  ('pc_0620_136', 's_0620', 'IGCSE', '["P1","P3","P6"]', '{"P6":0.2}'),
  ('pc_0620_145', 's_0620', 'IGCSE', '["P1","P4","P5"]', '{"P5":0.2}'),
  ('pc_0620_146', 's_0620', 'IGCSE', '["P1","P4","P6"]', '{"P6":0.2}'),
  ('pc_0620_235', 's_0620', 'IGCSE', '["P2","P3","P5"]', '{"P5":0.2}'),
  ('pc_0620_236', 's_0620', 'IGCSE', '["P2","P3","P6"]', '{"P6":0.2}'),
  ('pc_0620_245', 's_0620', 'IGCSE', '["P2","P4","P5"]', '{"P5":0.2}'),
  ('pc_0620_246', 's_0620', 'IGCSE', '["P2","P4","P6"]', '{"P6":0.2}');

-- 0606 / 0495 / 0511
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_0606_p1p2', 's_0606', 'IGCSE', '["P1","P2"]', '{"P1":0.5,"P2":0.5}'),
  ('pc_0495_p1p2', 's_0495', 'IGCSE', '["P1","P2"]', '{"P1":0.54,"P2":0.46}'),
  ('pc_0511_p1p2p3', 's_0511', 'IGCSE', '["P1","P2","P3"]', '{"P1":0.5,"P2":0.25,"P3":0.25}');

-- 0460：P1+P2 + (C3 或 P4)
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_0460_c3', 's_0460', 'IGCSE', '["P1","P2","C3"]', NULL),
  ('pc_0460_p4', 's_0460', 'IGCSE', '["P1","P2","P4"]', NULL);

-- 4024（O Level 占位）
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_4024_p1p2', 's_4024', 'O_LEVEL', '["P1","P2"]', '{"P1":0.5,"P2":0.5}');

-- 9709：AS 三选一（60/40）；A Level 两套（30/30/20/20）
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_9709_as_12', 's_9709', 'AS', '["P1","P2"]', '{"P1":0.6,"P2":0.4}'),
  ('pc_9709_as_14', 's_9709', 'AS', '["P1","P4"]', '{"P1":0.6,"P4":0.4}'),
  ('pc_9709_as_15', 's_9709', 'AS', '["P1","P5"]', '{"P1":0.6,"P5":0.4}'),
  ('pc_9709_al_1345', 's_9709', 'A_LEVEL', '["P1","P3","P4","P5"]', '{"P1":0.3,"P3":0.3,"P4":0.2,"P5":0.2}'),
  ('pc_9709_al_1356', 's_9709', 'A_LEVEL', '["P1","P3","P5","P6"]', '{"P1":0.3,"P3":0.3,"P5":0.2,"P6":0.2}');

-- 9231：AS = P1+(P3 或 P4)；A Level = P1+P2+P3+P4
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_9231_as_13', 's_9231', 'AS', '["P1","P3"]', '{"P1":0.6,"P3":0.4}'),
  ('pc_9231_as_14', 's_9231', 'AS', '["P1","P4"]', '{"P1":0.6,"P4":0.4}'),
  ('pc_9231_al_1234', 's_9231', 'A_LEVEL', '["P1","P2","P3","P4"]', '{"P1":0.3,"P2":0.3,"P3":0.2,"P4":0.2}');

-- 9702 / 9700 / 9701：AS = P1+P2+P3（31/46/23）；A Level = 五卷（15.5/23/11.5/38.5/11.5）
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_9702_as', 's_9702', 'AS', '["P1","P2","P3"]', '{"P1":0.31,"P2":0.46,"P3":0.23}'),
  ('pc_9702_al', 's_9702', 'A_LEVEL', '["P1","P2","P3","P4","P5"]', '{"P1":0.155,"P2":0.23,"P3":0.115,"P4":0.385,"P5":0.115}'),
  ('pc_9700_as', 's_9700', 'AS', '["P1","P2","P3"]', '{"P1":0.31,"P2":0.46,"P3":0.23}'),
  ('pc_9700_al', 's_9700', 'A_LEVEL', '["P1","P2","P3","P4","P5"]', '{"P1":0.155,"P2":0.23,"P3":0.115,"P4":0.385,"P5":0.115}'),
  ('pc_9701_as', 's_9701', 'AS', '["P1","P2","P3"]', '{"P1":0.31,"P2":0.46,"P3":0.23}'),
  ('pc_9701_al', 's_9701', 'A_LEVEL', '["P1","P2","P3","P4","P5"]', '{"P1":0.155,"P2":0.23,"P3":0.115,"P4":0.385,"P5":0.115}');

-- 9696：AS = P1+P2；A Level = P1..P4（各 25%）
INSERT OR IGNORE INTO paper_combos (id, subject_id, qualification, papers_json, weights_json) VALUES
  ('pc_9696_as', 's_9696', 'AS', '["P1","P2"]', '{"P1":0.5,"P2":0.5}'),
  ('pc_9696_al', 's_9696', 'A_LEVEL', '["P1","P2","P3","P4"]', '{"P1":0.25,"P2":0.25,"P3":0.25,"P4":0.25}');

-- ---------- 评分维度（rubric bands） ----------
-- 0511 口语：grammar / vocabulary / development / pronunciation，各 0-10
INSERT OR IGNORE INTO rubric_bands (id, subject_id, rubric_key, dimension_en, dimension_zh, band, score_min, score_max, descriptor_en, descriptor_zh) VALUES
  ('rb_0511_speaking_grammar', 's_0511', '0511_speaking', 'Grammar', '语法', 1, 0, 10, 'Range and accuracy of grammatical structures.', '语法结构的多样性与准确性。'),
  ('rb_0511_speaking_vocab', 's_0511', '0511_speaking', 'Vocabulary', '词汇', 1, 0, 10, 'Range and precision of vocabulary.', '词汇的广度与准确性。'),
  ('rb_0511_speaking_dev', 's_0511', '0511_speaking', 'Development', '内容展开', 1, 0, 10, 'Relevance, coherence and development of ideas.', '内容的相关性、连贯性与展开程度。'),
  ('rb_0511_speaking_pron', 's_0511', '0511_speaking', 'Pronunciation', '语音', 1, 0, 10, 'Intelligibility, stress and intonation.', '可理解度、重音与语调。');

-- 0460 coursework：5 个 AO 维度，各 12 分（合计 60）
INSERT OR IGNORE INTO rubric_bands (id, subject_id, rubric_key, dimension_en, dimension_zh, band, score_min, score_max, descriptor_en, descriptor_zh) VALUES
  ('rb_0460_cw_ao1', 's_0460', '0460_coursework', 'AO1 Knowledge', 'AO1 知识', 1, 0, 12, 'Knowledge and understanding of geographical content.', '地理知识的掌握与理解。'),
  ('rb_0460_cw_ao2', 's_0460', '0460_coursework', 'AO2 Application', 'AO2 应用', 1, 0, 12, 'Application of knowledge to unfamiliar contexts.', '将知识应用到新情境。'),
  ('rb_0460_cw_ao3', 's_0460', '0460_coursework', 'AO3 Skills', 'AO3 技能', 1, 0, 12, 'Enquiry and fieldwork skills.', '调查与野外工作技能。'),
  ('rb_0460_cw_ao4', 's_0460', '0460_coursework', 'AO4 Analysis', 'AO4 分析', 1, 0, 12, 'Analysis and interpretation of evidence.', '证据分析与解读。'),
  ('rb_0460_cw_ao5', 's_0460', '0460_coursework', 'AO5 Evaluation', 'AO5 评价', 1, 0, 12, 'Evaluation and reasoned conclusions.', '评价与有依据的结论。');

-- ---------- 大纲骨架：每科 1 单元 ----------
INSERT OR IGNORE INTO units (id, subject_id, syllabus_version_id, parent_id, order_index, title_en, title_zh) VALUES
  ('u_0580_01', 's_0580', 'sv_0580_2025_2027', NULL, 1, 'Unit 1 · Number and algebra', '第一单元 · 数与代数'),
  ('u_0625_01', 's_0625', 'sv_0625_2025_2027', NULL, 1, 'Unit 1 · Motion, forces and energy', '第一单元 · 运动、力与能量'),
  ('u_0610_01', 's_0610', 'sv_0610_2025_2027', NULL, 1, 'Unit 1 · Cells and transport', '第一单元 · 细胞与物质运输'),
  ('u_0620_01', 's_0620', 'sv_0620_2025_2027', NULL, 1, 'Unit 1 · Particles and atomic structure', '第一单元 · 粒子与原子结构'),
  ('u_0606_01', 's_0606', 'sv_0606_2025_2027', NULL, 1, 'Unit 1 · Functions and graphs', '第一单元 · 函数与图像'),
  ('u_0460_01', 's_0460', 'sv_0460_2025_2027', NULL, 1, 'Unit 1 · Population and settlement', '第一单元 · 人口与聚落'),
  ('u_0495_01', 's_0495', 'sv_0495_2025_2027', NULL, 1, 'Unit 1 · Research methods', '第一单元 · 研究方法'),
  ('u_0511_01', 's_0511', 'sv_0511_2025_2027', NULL, 1, 'Unit 1 · Reading and writing skills', '第一单元 · 阅读与写作技能');

-- ---------- 知识点（LO）：4 科精铺各 3 条，4 科骨架各 2 条 ----------
INSERT OR IGNORE INTO learning_outcomes (id, unit_id, code, title_en, title_zh, tier_scope, content_stage, content_en, content_zh, status) VALUES
  ('lo_0580_1_1', 'u_0580_01', '0580.1.1', 'Functions and straight-line graphs', '函数与直线图像', NULL, NULL,
   'A function maps each input to exactly one output. The gradient of a straight line measures how fast the output changes: gradient = change in y / change in x.', '函数把每个输入映射到唯一的输出。直线的 gradient（斜率）表示输出变化的速度：斜率 = y 的变化量 / x 的变化量。', 'approved'),
  ('lo_0580_1_2', 'u_0580_01', '0580.1.2', 'Vectors', '向量', NULL, NULL,
   'A vector has both magnitude and direction. Vectors can be added end to end, and multiplying by a scalar changes the magnitude but not the direction.', 'vector（向量）同时具有大小和方向。向量可以首尾相加，乘以标量只改变大小、不改变方向。', 'approved'),
  ('lo_0580_1_3', 'u_0580_01', '0580.1.3', 'Probability', '概率', NULL, NULL,
   'Probability measures how likely an event is, on a scale from 0 to 1. For equally likely outcomes, probability = number of favourable outcomes / total outcomes.', 'probability（概率）用 0 到 1 衡量事件发生的可能性。等可能结果下，概率 = 有利结果数 / 总结果数。', 'approved'),
  ('lo_0625_1_1', 'u_0625_01', '0625.1.1', 'Speed and velocity', '速率与速度', NULL, NULL,
   'Speed is the distance travelled per unit time. Velocity is speed in a stated direction, so a change of direction changes the velocity even when the speed stays the same.', 'speed（速率）是单位时间内走过的距离。velocity（速度）是带方向的速率，因此即使速率不变，改变方向也会改变速度。', 'approved'),
  ('lo_0625_1_2', 'u_0625_01', '0625.1.2', 'Acceleration', '加速度', NULL, NULL,
   'Acceleration is the change in velocity per unit time. A negative acceleration means the velocity is decreasing in the chosen positive direction.', 'acceleration（加速度）是单位时间内速度的变化量。加速度为负表示速度沿所选正方向减小。', 'approved'),
  ('lo_0625_1_3', 'u_0625_01', '0625.1.3', 'Forces and motion', '力与运动', NULL, NULL,
   'A resultant force changes an object''s motion. Force is measured in newtons, and when forces are balanced the object stays at rest or moves at constant velocity.', '合力会改变物体的运动状态。force（力）的单位是牛顿；当受力平衡时，物体保持静止或匀速运动。', 'approved'),
  ('lo_0610_1_1', 'u_0610_01', '0610.1.1', 'Cell structure and enzymes', '细胞结构与酶', NULL, NULL,
   'A cell is the basic unit of life. Enzymes are proteins that catalyse reactions; each enzyme has an optimum temperature and pH.', 'cell（细胞）是生命的基本单位。enzyme（酶）是催化反应的蛋白质，每种酶都有最适温度与 pH。', 'approved'),
  ('lo_0610_1_2', 'u_0610_01', '0610.1.2', 'Diffusion', '扩散', NULL, NULL,
   'Diffusion is the net movement of particles from a region of higher concentration to a region of lower concentration, down a concentration gradient.', 'diffusion（扩散）是粒子沿浓度梯度从高浓度区域向低浓度区域的净移动。', 'approved'),
  ('lo_0610_1_3', 'u_0610_01', '0610.1.3', 'Osmosis', '渗透', NULL, NULL,
   'Osmosis is the diffusion of water through a partially permeable membrane from a dilute solution to a concentrated solution.', 'osmosis（渗透）是水分子通过半透膜，从稀溶液向浓溶液的扩散。', 'approved'),
  ('lo_0620_1_1', 'u_0620_01', '0620.1.1', 'Atomic structure', '原子结构', NULL, NULL,
   'An atom consists of a nucleus containing protons and neutrons, surrounded by electrons. The proton number defines the element.', 'atom（原子）由含质子和中子的原子核与核外电子组成。质子数决定元素种类。', 'approved'),
  ('lo_0620_1_2', 'u_0620_01', '0620.1.2', 'Ionic bonding', '离子键', NULL, NULL,
   'An ion is a charged particle formed when an atom gains or loses electrons. An ionic bond is the electrostatic attraction between oppositely charged ions.', 'ion（离子）是原子得失电子后形成的带电粒子。ionic bond（离子键）是带相反电荷离子之间的静电吸引。', 'approved'),
  ('lo_0620_1_3', 'u_0620_01', '0620.1.3', 'Covalent bonding and the mole', '共价键与摩尔', NULL, NULL,
   'In a covalent bond, atoms share pairs of electrons. The mole is the amount of substance containing 6.02 x 10^23 particles.', '在 covalent bond（共价键）中，原子共享电子对。mole（摩尔）是含 6.02 x 10^23 个粒子的物质的量。', 'approved'),
  ('lo_0606_1_1', 'u_0606_01', '0606.1.1', 'Composite and inverse functions', '复合函数与反函数', NULL, NULL,
   'A composite function applies one function after another: fg(x) means g first, then f.', '复合函数依次应用两个函数：fg(x) 表示先算 g，再算 f。', 'approved'),
  ('lo_0606_1_2', 'u_0606_01', '0606.1.2', 'Logarithms and indices', '对数与指数', NULL, NULL,
   'A logarithm answers the question: to what power must the base be raised? log2 8 = 3 because 2^3 = 8.', '对数回答“底数要升到几次方”。因为 2^3 = 8，所以 log2 8 = 3。', 'approved'),
  ('lo_0460_1_1', 'u_0460_01', '0460.1.1', 'Population structure', '人口结构', NULL, NULL,
   'A population pyramid shows the age and sex structure of a population. A wide base indicates a high birth rate.', '人口金字塔显示人口的年龄与性别结构。底部宽表明出生率高。', 'approved'),
  ('lo_0460_1_2', 'u_0460_01', '0460.1.2', 'Migration and settlement', '迁移与聚落', NULL, NULL,
   'Push factors encourage people to leave a place; pull factors attract them to a new place.', '推力因素促使人口迁出，拉力因素吸引人口迁入。', 'approved'),
  ('lo_0495_1_1', 'u_0495_01', '0495.1.1', 'Primary and secondary data', '一手与二手数据', NULL, NULL,
   'Primary data is collected first-hand by the researcher; secondary data already exists and is reused.', '一手数据由研究者亲自收集；二手数据是既有的、被再次使用的数据。', 'approved'),
  ('lo_0495_1_2', 'u_0495_01', '0495.1.2', 'Sampling and validity', '抽样与效度', NULL, NULL,
   'A random sample gives every member of the population an equal chance of selection. Validity means the research measures what it claims to measure.', '随机抽样使总体中每个成员被选中的机会相等。效度指研究确实测量了它声称要测量的内容。', 'approved'),
  ('lo_0511_1_1', 'u_0511_01', '0511.1.1', 'Reading for detail', '细节阅读', NULL, NULL,
   'Skim the passage to find the topic, then scan for the specific detail the question asks for.', '先略读全文把握主题，再定位题目要求的具体细节。', 'approved'),
  ('lo_0511_1_2', 'u_0511_01', '0511.1.2', 'Summary writing', '摘要写作', NULL, NULL,
   'A summary states the main points in your own words, keeping only information that answers the question.', '摘要用自己的话概括要点，只保留回答题目所需的信息。', 'approved');

-- ---------- 词汇（已审核示例词条；音频留空，阶段 4 批量生成 mp3） ----------
INSERT OR IGNORE INTO vocabulary (id, term_en, term_zh, ipa, pos, definition_en, definition_zh, subject_code, qualification, source_type, translation_status, status, audio_r2_key, audio_status) VALUES
  ('v_0580_gradient', 'gradient', '斜率', '/ˈɡreɪdiənt/', 'noun', 'The steepness of a line: change in y divided by change in x.', '直线的倾斜程度：y 的变化量除以 x 的变化量。', '0580', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0580_vector', 'vector', '向量', '/ˈvektə/', 'noun', 'A quantity with both magnitude and direction.', '同时具有大小与方向的量。', '0580', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0580_probability', 'probability', '概率', '/ˌprɒbəˈbɪləti/', 'noun', 'A measure between 0 and 1 of how likely an event is.', '衡量事件发生可能性的 0 到 1 之间的数值。', '0580', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0580_function', 'function', '函数', '/ˈfʌŋkʃn/', 'noun', 'A rule that maps each input to exactly one output.', '把每个输入映射到唯一输出的规则。', '0580', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0625_speed', 'speed', '速率', '/spiːd/', 'noun', 'Distance travelled per unit time (scalar).', '单位时间内走过的距离（标量）。', '0625', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0625_velocity', 'velocity', '速度', '/vəˈlɒsəti/', 'noun', 'Speed in a stated direction (vector).', '带方向的速度（矢量）。', '0625', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0625_acceleration', 'acceleration', '加速度', '/əkˌseləˈreɪʃn/', 'noun', 'Change in velocity per unit time.', '单位时间内速度的变化量。', '0625', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0625_force', 'force', '力', '/fɔːs/', 'noun', 'A push or pull that can change an object''s motion or shape.', '能改变物体运动状态或形状的推或拉。', '0625', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0610_cell', 'cell', '细胞', '/sel/', 'noun', 'The basic structural and functional unit of living organisms.', '生物体结构与功能的基本单位。', '0610', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0610_diffusion', 'diffusion', '扩散', '/dɪˈfjuːʒn/', 'noun', 'Net movement of particles from high to low concentration.', '粒子从高浓度向低浓度的净移动。', '0610', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0610_osmosis', 'osmosis', '渗透', '/ɒzˈməʊsɪs/', 'noun', 'Diffusion of water through a partially permeable membrane.', '水分子通过半透膜的扩散。', '0610', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0610_enzyme', 'enzyme', '酶', '/ˈenzaɪm/', 'noun', 'A protein that catalyses a biochemical reaction.', '催化生化反应的蛋白质。', '0610', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0620_atom', 'atom', '原子', '/ˈætəm/', 'noun', 'The smallest particle of an element that retains its chemical properties.', '保持元素化学性质的最小粒子。', '0620', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0620_ion', 'ion', '离子', '/ˈaɪən/', 'noun', 'A charged particle formed by loss or gain of electrons.', '原子得失电子形成的带电粒子。', '0620', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0620_mole', 'mole', '摩尔', '/məʊl/', 'noun', 'Amount of substance containing 6.02 x 10^23 particles.', '含 6.02 x 10^23 个粒子的物质的量。', '0620', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none'),
  ('v_0620_covalent_bond', 'covalent bond', '共价键', '/kəʊˈveɪlənt bɒnd/', 'noun', 'A bond formed by a shared pair of electrons.', '由共享电子对形成的化学键。', '0620', 'IGCSE', 'seed', 'human', 'approved', NULL, 'none');

-- ---------- 原创样例题（全部 pending，审核后才对学生可见） ----------
-- 0580 数学（8 题，其中 1 道 4 得分点结构化题用于部分得分验收）
INSERT OR IGNORE INTO questions (id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty, source_type, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, explanation_en, explanation_zh, status) VALUES
  ('q_0580_01', 's_0580', 'IGCSE', 'EXTENDED', 'sv_0580_2025_2027', 'P2', 'single_choice', 1, 'original',
   'Solve 3x + 5 = 20.', '解方程 3x + 5 = 20。', '["A. x = 5","B. x = 15","C. x = 25","D. x = 5/3"]', '["A. x = 5","B. x = 15","C. x = 25","D. x = 5/3"]', 'A', 1,
   '[{"point_en":"Subtract 5 from both sides: 3x = 15","point_zh":"两边减 5 得 3x = 15","marks":1}]', '[{"point_en":"Subtract 5 from both sides: 3x = 15","point_zh":"两边减 5 得 3x = 15","marks":1}]', 'mark_points',
   '3x = 15, so x = 5.', '3x = 15，所以 x = 5。', 'pending'),
  ('q_0580_02', 's_0580', 'IGCSE', 'EXTENDED', 'sv_0580_2025_2027', 'P2', 'single_choice', 2, 'original',
   'Expand (x + 3)(x - 2).', '展开 (x + 3)(x - 2)。', '["A. x^2 + x - 6","B. x^2 - x - 6","C. x^2 + 5x - 6","D. x^2 - 5x + 6"]', '["A. x^2 + x - 6","B. x^2 - x - 6","C. x^2 + 5x - 6","D. x^2 - 5x + 6"]', 'A', 1,
   '[{"point_en":"Multiply out: x^2 - 2x + 3x - 6","point_zh":"逐项相乘得 x^2 - 2x + 3x - 6","marks":1}]', '[{"point_en":"Multiply out: x^2 - 2x + 3x - 6","point_zh":"逐项相乘得 x^2 - 2x + 3x - 6","marks":1}]', 'mark_points',
   'x^2 + x - 6.', 'x^2 + x - 6。', 'pending'),
  ('q_0580_03', 's_0580', 'IGCSE', 'EXTENDED', 'sv_0580_2025_2027', 'P4', 'single_choice', 2, 'original',
   'Find the gradient of the line through (1, 2) and (3, 8).', '求过点 (1, 2) 与 (3, 8) 的直线斜率。', '["A. 2","B. 3","C. 4","D. 6"]', '["A. 2","B. 3","C. 4","D. 6"]', 'B', 1,
   '[{"point_en":"gradient = (8 - 2) / (3 - 1) = 3","point_zh":"斜率 = (8 - 2) / (3 - 1) = 3","marks":1}]', '[{"point_en":"gradient = (8 - 2) / (3 - 1) = 3","point_zh":"斜率 = (8 - 2) / (3 - 1) = 3","marks":1}]', 'mark_points',
   'Using the gradient formula gives 3.', '代入斜率公式得 3。', 'pending'),
  ('q_0580_04', 's_0580', 'IGCSE', 'EXTENDED', 'sv_0580_2025_2027', 'P4', 'single_choice', 1, 'original',
   'A fair six-sided die is rolled once. What is the probability of an even number?', '掷一次均匀六面骰子，得到偶数的概率是多少？', '["A. 1/6","B. 1/3","C. 1/2","D. 2/3"]', '["A. 1/6","B. 1/3","C. 1/2","D. 2/3"]', 'C', 1,
   '[{"point_en":"Three even outcomes out of six: 3/6 = 1/2","point_zh":"六个结果中三个偶数：3/6 = 1/2","marks":1}]', '[{"point_en":"Three even outcomes out of six: 3/6 = 1/2","point_zh":"六个结果中三个偶数：3/6 = 1/2","marks":1}]', 'mark_points',
   '2, 4 and 6 are even, so the probability is 1/2.', '2、4、6 为偶数，概率为 1/2。', 'pending'),
  ('q_0580_05', 's_0580', 'IGCSE', 'EXTENDED', 'sv_0580_2025_2027', 'P2', 'single_choice', 2, 'original',
   'Factorise x^2 - 9.', '因式分解 x^2 - 9。', '["A. (x - 3)^2","B. (x + 3)(x - 3)","C. (x + 9)(x - 1)","D. x(x - 9)"]', '["A. (x - 3)^2","B. (x + 3)(x - 3)","C. (x + 9)(x - 1)","D. x(x - 9)"]', 'B', 1,
   '[{"point_en":"Difference of two squares: (x + 3)(x - 3)","point_zh":"平方差公式：(x + 3)(x - 3)","marks":1}]', '[{"point_en":"Difference of two squares: (x + 3)(x - 3)","point_zh":"平方差公式：(x + 3)(x - 3)","marks":1}]', 'mark_points',
   'x^2 - 3^2 factorises to (x + 3)(x - 3).', 'x^2 - 3^2 可分解为 (x + 3)(x - 3)。', 'pending'),
  ('q_0580_06', 's_0580', 'IGCSE', 'EXTENDED', 'sv_0580_2025_2027', 'P2', 'single_choice', 2, 'original',
   'Solve 2^x = 32.', '解 2^x = 32。', '["A. x = 4","B. x = 5","C. x = 6","D. x = 16"]', '["A. x = 4","B. x = 5","C. x = 6","D. x = 16"]', 'B', 1,
   '[{"point_en":"2^5 = 32, so x = 5","point_zh":"2^5 = 32，所以 x = 5","marks":1}]', '[{"point_en":"2^5 = 32, so x = 5","point_zh":"2^5 = 32，所以 x = 5","marks":1}]', 'mark_points',
   'Repeated multiplication by 2 reaches 32 after five steps.', '连续乘 2 五次得到 32。', 'pending'),
  ('q_0580_07', 's_0580', 'IGCSE', 'EXTENDED', 'sv_0580_2025_2027', 'P4', 'single_choice', 2, 'original',
   'A car travels 150 km in 2.5 hours. What is its average speed?', '一辆车 2.5 小时行驶 150 km，平均速率是多少？', '["A. 50 km/h","B. 60 km/h","C. 75 km/h","D. 375 km/h"]', '["A. 50 km/h","B. 60 km/h","C. 75 km/h","D. 375 km/h"]', 'B', 1,
   '[{"point_en":"speed = distance / time = 150 / 2.5 = 60","point_zh":"速率 = 路程 / 时间 = 150 / 2.5 = 60","marks":1}]', '[{"point_en":"speed = distance / time = 150 / 2.5 = 60","point_zh":"速率 = 路程 / 时间 = 150 / 2.5 = 60","marks":1}]', 'mark_points',
   '150 divided by 2.5 equals 60.', '150 除以 2.5 等于 60。', 'pending'),
  ('q_0580_08', 's_0580', 'IGCSE', 'EXTENDED', 'sv_0580_2025_2027', 'P2', 'structured', 3, 'original',
   'Solve the simultaneous equations x + y = 7 and 2x - y = 2. Show your working.', '解方程组 x + y = 7 与 2x - y = 2，并写出步骤。', NULL, NULL, 'x=3, y=4', 4,
   '[{"point_en":"Add the equations to eliminate y: 3x = 9","point_zh":"两式相加消去 y：3x = 9","marks":1},{"point_en":"Obtain x = 3","point_zh":"得到 x = 3","marks":1},{"point_en":"Substitute to obtain y = 4","point_zh":"代回求得 y = 4","marks":1},{"point_en":"State the final answer as x = 3, y = 4","point_zh":"写出最终答案 x = 3, y = 4","marks":1}]', '[{"point_en":"Add the equations to eliminate y: 3x = 9","point_zh":"两式相加消去 y：3x = 9","marks":1},{"point_en":"Obtain x = 3","point_zh":"得到 x = 3","marks":1},{"point_en":"Substitute to obtain y = 4","point_zh":"代回求得 y = 4","marks":1},{"point_en":"State the final answer as x = 3, y = 4","point_zh":"写出最终答案 x = 3, y = 4","marks":1}]', 'mark_points',
   'Adding gives 3x = 9, so x = 3 and y = 4.', '两式相加得 3x = 9，所以 x = 3、y = 4。', 'pending');

-- 0625 物理（8 题）
INSERT OR IGNORE INTO questions (id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty, source_type, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, explanation_en, explanation_zh, status) VALUES
  ('q_0625_01', 's_0625', 'IGCSE', NULL, 'sv_0625_2025_2027', 'P1', 'single_choice', 1, 'original',
   'Which unit is used to measure force?', '测量力的单位是哪一个？', '["A. joule","B. newton","C. watt","D. pascal"]', '["A. 焦耳","B. 牛顿","C. 瓦特","D. 帕斯卡"]', 'B', 1,
   '[{"point_en":"Force is measured in newtons","point_zh":"力的单位是牛顿","marks":1}]', '[{"point_en":"Force is measured in newtons","point_zh":"力的单位是牛顿","marks":1}]', 'mark_points',
   'The newton is the SI unit of force.', '牛顿是力的国际单位。', 'pending'),
  ('q_0625_02', 's_0625', 'IGCSE', NULL, 'sv_0625_2025_2027', 'P1', 'single_choice', 2, 'original',
   'On a distance-time graph, what does the gradient represent?', '在位移-时间图像中，斜率表示什么？', '["A. acceleration","B. speed","C. force","D. mass"]', '["A. 加速度","B. 速率","C. 力","D. 质量"]', 'B', 1,
   '[{"point_en":"Gradient of distance-time graph = speed","point_zh":"位移-时间图像的斜率 = 速率","marks":1}]', '[{"point_en":"Gradient of distance-time graph = speed","point_zh":"位移-时间图像的斜率 = 速率","marks":1}]', 'mark_points',
   'The gradient is distance divided by time, which is speed.', '斜率是路程除以时间，即速率。', 'pending'),
  ('q_0625_03', 's_0625', 'IGCSE', NULL, 'sv_0625_2025_2027', 'P3', 'single_choice', 2, 'original',
   'A mass of 10 kg is on the Moon where g = 1.6 N/kg. What is its weight?', '质量 10 kg 的物体在月球上（g = 1.6 N/kg），其重力是多少？', '["A. 1.6 N","B. 10 N","C. 16 N","D. 98 N"]', '["A. 1.6 N","B. 10 N","C. 16 N","D. 98 N"]', 'C', 1,
   '[{"point_en":"W = mg = 10 x 1.6 = 16 N","point_zh":"W = mg = 10 x 1.6 = 16 N","marks":1}]', '[{"point_en":"W = mg = 10 x 1.6 = 16 N","point_zh":"W = mg = 10 x 1.6 = 16 N","marks":1}]', 'mark_points',
   'Weight equals mass times gravitational field strength.', '重力等于质量乘以重力场强度。', 'pending'),
  ('q_0625_04', 's_0625', 'IGCSE', NULL, 'sv_0625_2025_2027', 'P3', 'single_choice', 1, 'original',
   'Which energy store increases when a spring is stretched?', '弹簧被拉伸时，哪种能量储存增加？', '["A. chemical","B. elastic potential","C. thermal","D. nuclear"]', '["A. 化学能","B. 弹性势能","C. 热能","D. 核能"]', 'B', 1,
   '[{"point_en":"Stretching a spring stores elastic potential energy","point_zh":"拉伸弹簧储存弹性势能","marks":1}]', '[{"point_en":"Stretching a spring stores elastic potential energy","point_zh":"拉伸弹簧储存弹性势能","marks":1}]', 'mark_points',
   'Work done in stretching is stored elastically.', '拉伸所做的功以弹性势能形式储存。', 'pending'),
  ('q_0625_05', 's_0625', 'IGCSE', NULL, 'sv_0625_2025_2027', 'P3', 'single_choice', 3, 'original',
   'Two forces of 3 N and 4 N act at right angles. What is the magnitude of the resultant force?', '两个 3 N 与 4 N 的力互相垂直，合力大小是多少？', '["A. 1 N","B. 5 N","C. 7 N","D. 12 N"]', '["A. 1 N","B. 5 N","C. 7 N","D. 12 N"]', 'B', 1,
   '[{"point_en":"Pythagoras: sqrt(3^2 + 4^2) = 5 N","point_zh":"勾股定理：sqrt(3^2 + 4^2) = 5 N","marks":1}]', '[{"point_en":"Pythagoras: sqrt(3^2 + 4^2) = 5 N","point_zh":"勾股定理：sqrt(3^2 + 4^2) = 5 N","marks":1}]', 'mark_points',
   'Perpendicular forces add as vectors via Pythagoras.', '垂直方向的力按矢量勾股合成。', 'pending'),
  ('q_0625_06', 's_0625', 'IGCSE', NULL, 'sv_0625_2025_2027', 'P3', 'single_choice', 2, 'original',
   'A car accelerates from rest to 20 m/s in 4 s. What is its acceleration?', '汽车从静止加速到 20 m/s 用时 4 s，加速度是多少？', '["A. 4 m/s^2","B. 5 m/s^2","C. 20 m/s^2","D. 80 m/s^2"]', '["A. 4 m/s^2","B. 5 m/s^2","C. 20 m/s^2","D. 80 m/s^2"]', 'B', 1,
   '[{"point_en":"a = change in velocity / time = 20 / 4 = 5","point_zh":"a = 速度变化量 / 时间 = 20 / 4 = 5","marks":1}]', '[{"point_en":"a = change in velocity / time = 20 / 4 = 5","point_zh":"a = 速度变化量 / 时间 = 20 / 4 = 5","marks":1}]', 'mark_points',
   '20 m/s divided by 4 s is 5 m/s^2.', '20 m/s 除以 4 s 得 5 m/s^2。', 'pending'),
  ('q_0625_07', 's_0625', 'IGCSE', NULL, 'sv_0625_2025_2027', 'P3', 'single_choice', 3, 'original',
   'A falling object reaches terminal velocity when...', '下落的物体达到收尾速度时……', '["A. gravity stops acting","B. air resistance equals its weight","C. its mass becomes zero","D. its acceleration is maximum"]', '["A. 重力停止作用","B. 空气阻力等于其重力","C. 质量变为零","D. 加速度最大"]', 'B', 1,
   '[{"point_en":"At terminal velocity the resultant force is zero because drag equals weight","point_zh":"收尾速度时阻力等于重力，合力为零","marks":1}]', '[{"point_en":"At terminal velocity the resultant force is zero because drag equals weight","point_zh":"收尾速度时阻力等于重力，合力为零","marks":1}]', 'mark_points',
   'Balanced forces mean no acceleration.', '受力平衡意味着不再加速。', 'pending'),
  ('q_0625_08', 's_0625', 'IGCSE', NULL, 'sv_0625_2025_2027', 'P3', 'single_choice', 2, 'original',
   'A resultant force of 6 N acts on a 2 kg mass. What is the acceleration?', '6 N 的合力作用于 2 kg 物体，加速度是多少？', '["A. 2 m/s^2","B. 3 m/s^2","C. 6 m/s^2","D. 12 m/s^2"]', '["A. 2 m/s^2","B. 3 m/s^2","C. 6 m/s^2","D. 12 m/s^2"]', 'B', 1,
   '[{"point_en":"F = ma, so a = F/m = 6/2 = 3","point_zh":"F = ma，所以 a = F/m = 6/2 = 3","marks":1}]', '[{"point_en":"F = ma, so a = F/m = 6/2 = 3","point_zh":"F = ma，所以 a = F/m = 6/2 = 3","marks":1}]', 'mark_points',
   'Newton second law gives 3 m/s^2.', '由牛顿第二定律得 3 m/s^2。', 'pending');

-- 0610 生物（8 题）
INSERT OR IGNORE INTO questions (id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty, source_type, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, explanation_en, explanation_zh, status) VALUES
  ('q_0610_01', 's_0610', 'IGCSE', NULL, 'sv_0610_2025_2027', 'P1', 'single_choice', 1, 'original',
   'What is the main function of red blood cells?', '红细胞的主要功能是什么？', '["A. transport oxygen","B. produce antibodies","C. clot blood","D. digest starch"]', '["A. 运输氧气","B. 产生抗体","C. 凝血","D. 消化淀粉"]', 'A', 1,
   '[{"point_en":"Red blood cells contain haemoglobin and transport oxygen","point_zh":"红细胞含血红蛋白，负责运输氧气","marks":1}]', '[{"point_en":"Red blood cells contain haemoglobin and transport oxygen","point_zh":"红细胞含血红蛋白，负责运输氧气","marks":1}]', 'mark_points',
   'Haemoglobin binds oxygen in the lungs.', '血红蛋白在肺部与氧结合。', 'pending'),
  ('q_0610_02', 's_0610', 'IGCSE', NULL, 'sv_0610_2025_2027', 'P3', 'single_choice', 2, 'original',
   'Diffusion is best described as...', '扩散最准确的描述是……', '["A. movement of water through a membrane","B. net movement of particles down a concentration gradient","C. active transport using ATP","D. breakdown of molecules by enzymes"]', '["A. 水通过膜的移动","B. 粒子沿浓度梯度的净移动","C. 消耗 ATP 的主动运输","D. 酶对分子的分解"]', 'B', 1,
   '[{"point_en":"Diffusion is passive net movement from high to low concentration","point_zh":"扩散是顺浓度梯度的被动净移动","marks":1}]', '[{"point_en":"Diffusion is passive net movement from high to low concentration","point_zh":"扩散是顺浓度梯度的被动净移动","marks":1}]', 'mark_points',
   'No energy is required for diffusion.', '扩散不需要消耗能量。', 'pending'),
  ('q_0610_03', 's_0610', 'IGCSE', NULL, 'sv_0610_2025_2027', 'P3', 'single_choice', 3, 'original',
   'Water moves into a plant root hair cell by osmosis because...', '水通过渗透进入植物根毛细胞，因为……', '["A. the soil solution is more concentrated","B. the cell has a lower water potential","C. the cell membrane is fully permeable","D. active transport pumps water in"]', '["A. 土壤溶液浓度更高","B. 细胞水势更低","C. 细胞膜全透","D. 主动运输把水打入"]', 'B', 1,
   '[{"point_en":"Water moves from higher to lower water potential into the root hair cell","point_zh":"水从高水势向低水势进入根毛细胞","marks":1}]', '[{"point_en":"Water moves from higher to lower water potential into the root hair cell","point_zh":"水从高水势向低水势进入根毛细胞","marks":1}]', 'mark_points',
   'The cell has a lower water potential than the soil solution.', '细胞水势低于土壤溶液。', 'pending'),
  ('q_0610_04', 's_0610', 'IGCSE', NULL, 'sv_0610_2025_2027', 'P3', 'single_choice', 2, 'original',
   'Most human enzymes work fastest at about...', '人体大多数酶的最适温度约为……', '["A. 0 °C","B. 20 °C","C. 37 °C","D. 80 °C"]', '["A. 0 °C","B. 20 °C","C. 37 °C","D. 80 °C"]', 'C', 1,
   '[{"point_en":"Enzyme optimum is around body temperature, 37 °C","point_zh":"酶的最适温度约为体温 37 °C","marks":1}]', '[{"point_en":"Enzyme optimum is around body temperature, 37 °C","point_zh":"酶的最适温度约为体温 37 °C","marks":1}]', 'mark_points',
   'Above the optimum the enzyme denatures.', '超过最适温度酶会变性。', 'pending'),
  ('q_0610_05', 's_0610', 'IGCSE', NULL, 'sv_0610_2025_2027', 'P1', 'single_choice', 1, 'original',
   'In which organelle does photosynthesis take place?', '光合作用发生在哪种细胞器？', '["A. mitochondrion","B. chloroplast","C. ribosome","D. nucleus"]', '["A. 线粒体","B. 叶绿体","C. 核糖体","D. 细胞核"]', 'B', 1,
   '[{"point_en":"Chloroplasts contain chlorophyll for photosynthesis","point_zh":"叶绿体含叶绿素，进行光合作用","marks":1}]', '[{"point_en":"Chloroplasts contain chlorophyll for photosynthesis","point_zh":"叶绿体含叶绿素，进行光合作用","marks":1}]', 'mark_points',
   'Chlorophyll absorbs light in the chloroplast.', '叶绿素在叶绿体中吸收光能。', 'pending'),
  ('q_0610_06', 's_0610', 'IGCSE', NULL, 'sv_0610_2025_2027', 'P3', 'single_choice', 2, 'original',
   'Which are products of aerobic respiration?', '有氧呼吸的产物是哪些？', '["A. oxygen and glucose","B. carbon dioxide and water","C. ethanol and carbon dioxide","D. lactic acid only"]', '["A. 氧气和葡萄糖","B. 二氧化碳和水","C. 乙醇和二氧化碳","D. 仅乳酸"]', 'B', 1,
   '[{"point_en":"Aerobic respiration produces carbon dioxide and water","point_zh":"有氧呼吸产生二氧化碳和水","marks":1}]', '[{"point_en":"Aerobic respiration produces carbon dioxide and water","point_zh":"有氧呼吸产生二氧化碳和水","marks":1}]', 'mark_points',
   'Glucose and oxygen react to release energy.', '葡萄糖与氧反应释放能量。', 'pending'),
  ('q_0610_07', 's_0610', 'IGCSE', NULL, 'sv_0610_2025_2027', 'P3', 'single_choice', 3, 'original',
   'A root hair cell is adapted for absorption because it has...', '根毛细胞适于吸收，因为它具有……', '["A. a large surface area and a thin wall","B. many chloroplasts","C. a thick waxy cuticle","D. no nucleus"]', '["A. 较大表面积和薄壁","B. 大量叶绿体","C. 厚蜡质角质层","D. 无细胞核"]', 'A', 1,
   '[{"point_en":"Long projection increases surface area for water and ion uptake","point_zh":"细长突起增大吸收水和离子的表面积","marks":1}]', '[{"point_en":"Long projection increases surface area for water and ion uptake","point_zh":"细长突起增大吸收水和离子的表面积","marks":1}]', 'mark_points',
   'Greater surface area speeds up absorption.', '更大表面积加快吸收。', 'pending'),
  ('q_0610_08', 's_0610', 'IGCSE', NULL, 'sv_0610_2025_2027', 'P3', 'single_choice', 1, 'original',
   'Which test detects starch?', '检测淀粉用哪种试剂？', '["A. Benedict solution","B. iodine solution","C. Biuret solution","D. ethanol"]', '["A. 本尼迪特试剂","B. 碘液","C. 双缩脲试剂","D. 乙醇"]', 'B', 1,
   '[{"point_en":"Iodine turns blue-black with starch","point_zh":"碘液遇淀粉变蓝黑","marks":1}]', '[{"point_en":"Iodine turns blue-black with starch","point_zh":"碘液遇淀粉变蓝黑","marks":1}]', 'mark_points',
   'Iodine is the standard starch test.', '碘液是标准淀粉检测法。', 'pending');

-- 0620 化学（8 题）
INSERT OR IGNORE INTO questions (id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty, source_type, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, explanation_en, explanation_zh, status) VALUES
  ('q_0620_01', 's_0620', 'IGCSE', NULL, 'sv_0620_2025_2027', 'P1', 'single_choice', 1, 'original',
   'Which number defines the element an atom belongs to?', '决定原子属于哪种元素的数字是？', '["A. nucleon number","B. proton number","C. neutron number","D. electron shell number"]', '["A. 核子数","B. 质子数","C. 中子数","D. 电子层数"]', 'B', 1,
   '[{"point_en":"Proton number (atomic number) defines the element","point_zh":"质子数（原子序数）决定元素种类","marks":1}]', '[{"point_en":"Proton number (atomic number) defines the element","point_zh":"质子数（原子序数）决定元素种类","marks":1}]', 'mark_points',
   'Each element has a unique proton number.', '每种元素的质子数唯一。', 'pending'),
  ('q_0620_02', 's_0620', 'IGCSE', NULL, 'sv_0620_2025_2027', 'P2', 'single_choice', 2, 'original',
   'An ionic bond typically forms between...', '离子键通常形成于……', '["A. two non-metals","B. a metal and a non-metal","C. two noble gases","D. two metals"]', '["A. 两种非金属","B. 金属与非金属","C. 两种惰性气体","D. 两种金属"]', 'B', 1,
   '[{"point_en":"Electron transfer from metal to non-metal forms ions","point_zh":"金属向非金属转移电子形成离子","marks":1}]', '[{"point_en":"Electron transfer from metal to non-metal forms ions","point_zh":"金属向非金属转移电子形成离子","marks":1}]', 'mark_points',
   'Oppositely charged ions attract electrostatically.', '带相反电荷的离子产生静电吸引。', 'pending'),
  ('q_0620_03', 's_0620', 'IGCSE', NULL, 'sv_0620_2025_2027', 'P2', 'single_choice', 3, 'original',
   'How many moles are in 4 g of helium (Ar = 4)?', '4 g 氦（Ar = 4）含多少摩尔？', '["A. 0.25 mol","B. 1 mol","C. 4 mol","D. 16 mol"]', '["A. 0.25 mol","B. 1 mol","C. 4 mol","D. 16 mol"]', 'B', 1,
   '[{"point_en":"moles = mass / Ar = 4 / 4 = 1","point_zh":"摩尔数 = 质量 / Ar = 4 / 4 = 1","marks":1}]', '[{"point_en":"moles = mass / Ar = 4 / 4 = 1","point_zh":"摩尔数 = 质量 / Ar = 4 / 4 = 1","marks":1}]', 'mark_points',
   'One mole of helium has a mass of 4 g.', '1 摩尔氦的质量为 4 g。', 'pending'),
  ('q_0620_04', 's_0620', 'IGCSE', NULL, 'sv_0620_2025_2027', 'P1', 'single_choice', 1, 'original',
   'An acidic solution has a pH of...', '酸性溶液的 pH 是……', '["A. exactly 7","B. less than 7","C. greater than 7","D. always 0"]', '["A. 恰好 7","B. 小于 7","C. 大于 7","D. 总为 0"]', 'B', 1,
   '[{"point_en":"Acids have pH below 7","point_zh":"酸的 pH 小于 7","marks":1}]', '[{"point_en":"Acids have pH below 7","point_zh":"酸的 pH 小于 7","marks":1}]', 'mark_points',
   'pH 7 is neutral; below 7 is acidic.', 'pH 7 为中性，小于 7 为酸性。', 'pending'),
  ('q_0620_05', 's_0620', 'IGCSE', NULL, 'sv_0620_2025_2027', 'P3', 'single_choice', 2, 'original',
   'Which equation is correctly balanced for the complete combustion of methane?', '甲烷完全燃烧的正确配平方程式是？', '["A. CH4 + O2 -> CO2 + H2O","B. CH4 + 2O2 -> CO2 + 2H2O","C. 2CH4 + O2 -> 2CO2 + H2O","D. CH4 + 3O2 -> CO2 + 3H2O"]', '["A. CH4 + O2 -> CO2 + H2O","B. CH4 + 2O2 -> CO2 + 2H2O","C. 2CH4 + O2 -> 2CO2 + H2O","D. CH4 + 3O2 -> CO2 + 3H2O"]', 'B', 1,
   '[{"point_en":"Balance C, H then O: CH4 + 2O2 -> CO2 + 2H2O","point_zh":"依次配平 C、H、O：CH4 + 2O2 -> CO2 + 2H2O","marks":1}]', '[{"point_en":"Balance C, H then O: CH4 + 2O2 -> CO2 + 2H2O","point_zh":"依次配平 C、H、O：CH4 + 2O2 -> CO2 + 2H2O","marks":1}]', 'mark_points',
   'Four hydrogen atoms need two water molecules.', '四个氢原子需要两个水分子。', 'pending'),
  ('q_0620_06', 's_0620', 'IGCSE', NULL, 'sv_0620_2025_2027', 'P2', 'single_choice', 2, 'original',
   'Isotopes of an element have the same number of...', '同种元素的同位素具有相同的……', '["A. neutrons","B. nucleons","C. protons","D. electrons in the nucleus"]', '["A. 中子数","B. 核子数","C. 质子数","D. 核内电子数"]', 'C', 1,
   '[{"point_en":"Isotopes have the same proton number but different neutron number","point_zh":"同位素质子数相同、中子数不同","marks":1}]', '[{"point_en":"Isotopes have the same proton number but different neutron number","point_zh":"同位素质子数相同、中子数不同","marks":1}]', 'mark_points',
   'Same protons, different neutrons.', '质子数相同，中子数不同。', 'pending'),
  ('q_0620_07', 's_0620', 'IGCSE', NULL, 'sv_0620_2025_2027', 'P3', 'single_choice', 3, 'original',
   'During electrolysis, reduction occurs at the...', '电解过程中，还原反应发生在……', '["A. anode","B. cathode","C. salt bridge","D. electrolyte surface"]', '["A. 阳极","B. 阴极","C. 盐桥","D. 电解质表面"]', 'B', 1,
   '[{"point_en":"At the cathode, positive ions gain electrons (reduction)","point_zh":"阴极处阳离子得电子（还原）","marks":1}]', '[{"point_en":"At the cathode, positive ions gain electrons (reduction)","point_zh":"阴极处阳离子得电子（还原）","marks":1}]', 'mark_points',
   'Gain of electrons is reduction.', '得电子即还原。', 'pending'),
  ('q_0620_08', 's_0620', 'IGCSE', NULL, 'sv_0620_2025_2027', 'P2', 'single_choice', 2, 'original',
   'What is the relative formula mass of CO2? (C = 12, O = 16)', 'CO2 的相对分子质量是多少？（C = 12，O = 16）', '["A. 28","B. 32","C. 44","D. 56"]', '["A. 28","B. 32","C. 44","D. 56"]', 'C', 1,
   '[{"point_en":"Mr = 12 + 2 x 16 = 44","point_zh":"Mr = 12 + 2 x 16 = 44","marks":1}]', '[{"point_en":"Mr = 12 + 2 x 16 = 44","point_zh":"Mr = 12 + 2 x 16 = 44","marks":1}]', 'mark_points',
   '12 + 32 = 44.', '12 + 32 = 44。', 'pending');

-- 0606 附加数学（4 题骨架）
INSERT OR IGNORE INTO questions (id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty, source_type, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, explanation_en, explanation_zh, status) VALUES
  ('q_0606_01', 's_0606', 'IGCSE', NULL, 'sv_0606_2025_2027', 'P1', 'single_choice', 2, 'original',
   'Given f(x) = 2x + 1 and g(x) = x^2, find fg(x).', '已知 f(x) = 2x + 1，g(x) = x^2，求 fg(x)。', '["A. 2x^2 + 1","B. (2x + 1)^2","C. 2x^2 + 2x + 1","D. 4x^2 + 1"]', '["A. 2x^2 + 1","B. (2x + 1)^2","C. 2x^2 + 2x + 1","D. 4x^2 + 1"]', 'A', 1,
   '[{"point_en":"Substitute g into f: f(x^2) = 2x^2 + 1","point_zh":"把 g 代入 f：f(x^2) = 2x^2 + 1","marks":1}]', '[{"point_en":"Substitute g into f: f(x^2) = 2x^2 + 1","point_zh":"把 g 代入 f：f(x^2) = 2x^2 + 1","marks":1}]', 'mark_points',
   'fg means apply g first.', 'fg 表示先应用 g。', 'pending'),
  ('q_0606_02', 's_0606', 'IGCSE', NULL, 'sv_0606_2025_2027', 'P1', 'single_choice', 1, 'original',
   'Evaluate log2 8.', '求 log2 8。', '["A. 2","B. 3","C. 4","D. 8"]', '["A. 2","B. 3","C. 4","D. 8"]', 'B', 1,
   '[{"point_en":"2^3 = 8, so log2 8 = 3","point_zh":"2^3 = 8，所以 log2 8 = 3","marks":1}]', '[{"point_en":"2^3 = 8, so log2 8 = 3","point_zh":"2^3 = 8，所以 log2 8 = 3","marks":1}]', 'mark_points',
   'The exponent needed is 3.', '所需指数为 3。', 'pending'),
  ('q_0606_03', 's_0606', 'IGCSE', NULL, 'sv_0606_2025_2027', 'P2', 'single_choice', 2, 'original',
   'Solve 3^(x) = 27.', '解 3^(x) = 27。', '["A. x = 2","B. x = 3","C. x = 9","D. x = 24"]', '["A. x = 2","B. x = 3","C. x = 9","D. x = 24"]', 'B', 1,
   '[{"point_en":"27 = 3^3, so x = 3","point_zh":"27 = 3^3，所以 x = 3","marks":1}]', '[{"point_en":"27 = 3^3, so x = 3","point_zh":"27 = 3^3，所以 x = 3","marks":1}]', 'mark_points',
   'Express 27 as a power of 3.', '把 27 写成 3 的幂。', 'pending'),
  ('q_0606_04', 's_0606', 'IGCSE', NULL, 'sv_0606_2025_2027', 'P2', 'single_choice', 1, 'original',
   'What is the exact value of sin 30 degrees?', 'sin 30° 的精确值是多少？', '["A. 1/2","B. sqrt(2)/2","C. sqrt(3)/2","D. 1"]', '["A. 1/2","B. sqrt(2)/2","C. sqrt(3)/2","D. 1"]', 'A', 1,
   '[{"point_en":"sin 30 degrees = 1/2","point_zh":"sin 30° = 1/2","marks":1}]', '[{"point_en":"sin 30 degrees = 1/2","point_zh":"sin 30° = 1/2","marks":1}]', 'mark_points',
   'Standard exact value.', '标准精确值。', 'pending');

-- 0460 地理（4 题骨架）
INSERT OR IGNORE INTO questions (id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty, source_type, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, explanation_en, explanation_zh, status) VALUES
  ('q_0460_01', 's_0460', 'IGCSE', NULL, 'sv_0460_2025_2027', 'P1', 'single_choice', 1, 'original',
   'A population pyramid with a wide base indicates...', '底部很宽的人口金字塔表明……', '["A. a high birth rate","B. an ageing population","C. a high death rate","D. low fertility"]', '["A. 高出生率","B. 人口老龄化","C. 高死亡率","D. 低生育率"]', 'A', 1,
   '[{"point_en":"A wide base shows a large young population and high birth rate","point_zh":"底部宽说明年轻人口多、出生率高","marks":1}]', '[{"point_en":"A wide base shows a large young population and high birth rate","point_zh":"底部宽说明年轻人口多、出生率高","marks":1}]', 'mark_points',
   'Each bar shows an age group.', '每根柱子代表一个年龄组。', 'pending'),
  ('q_0460_02', 's_0460', 'IGCSE', NULL, 'sv_0460_2025_2027', 'P1', 'single_choice', 2, 'original',
   'Which is a push factor for migration?', '下列哪项是人口迁移的推力因素？', '["A. better schools","B. high unemployment","C. higher wages","D. family already there"]', '["A. 更好的学校","B. 高失业率","C. 更高工资","D. 家人已在当地"]', 'B', 1,
   '[{"point_en":"Unemployment pushes people away from a place","point_zh":"失业促使人口迁出","marks":1}]', '[{"point_en":"Unemployment pushes people away from a place","point_zh":"失业促使人口迁出","marks":1}]', 'mark_points',
   'Push factors are negatives at the origin.', '推力因素是迁出地的不利条件。', 'pending'),
  ('q_0460_03', 's_0460', 'IGCSE', NULL, 'sv_0460_2025_2027', 'P1', 'single_choice', 2, 'original',
   'The site of a settlement refers to...', '聚落的 site（位置）指的是……', '["A. its position relative to other places","B. the land it is built on","C. its population size","D. its transport links"]', '["A. 相对于其他地点的位置","B. 它所建在的土地","C. 人口规模","D. 交通联系"]', 'B', 1,
   '[{"point_en":"Site is the actual land; situation is relative location","point_zh":"site 是实际土地，situation 是相对位置","marks":1}]', '[{"point_en":"Site is the actual land; situation is relative location","point_zh":"site 是实际土地，situation 是相对位置","marks":1}]', 'mark_points',
   'Site describes physical characteristics of the land.', 'site 描述土地本身的自然特征。', 'pending'),
  ('q_0460_04', 's_0460', 'IGCSE', NULL, 'sv_0460_2025_2027', 'P2', 'single_choice', 2, 'original',
   'A choropleth map shows data by...', '分级统计图（choropleth）通过什么表示数据？', '["A. shading areas by value","B. drawing arrows","C. plotting points","D. isobars"]', '["A. 按数值给区域着色","B. 画箭头","C. 标点","D. 等值线"]', 'A', 1,
   '[{"point_en":"Choropleth maps shade areas according to the value of a variable","point_zh":"分级统计图按变量数值给区域着色","marks":1}]', '[{"point_en":"Choropleth maps shade areas according to the value of a variable","point_zh":"分级统计图按变量数值给区域着色","marks":1}]', 'mark_points',
   'Darker shading means a higher value.', '颜色越深表示数值越高。', 'pending');

-- 0495 社会学（4 题骨架）
INSERT OR IGNORE INTO questions (id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty, source_type, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, explanation_en, explanation_zh, status) VALUES
  ('q_0495_01', 's_0495', 'IGCSE', NULL, 'sv_0495_2025_2027', 'P1', 'single_choice', 1, 'original',
   'Which is an example of primary data?', '下列哪项是一手数据的例子？', '["A. a government census report","B. answers from your own questionnaire","C. a textbook chapter","D. a news article"]', '["A. 政府人口普查报告","B. 你自己问卷得到的回答","C. 教科书章节","D. 新闻报道"]', 'B', 1,
   '[{"point_en":"Primary data is collected first-hand by the researcher","point_zh":"一手数据由研究者亲自收集","marks":1}]', '[{"point_en":"Primary data is collected first-hand by the researcher","point_zh":"一手数据由研究者亲自收集","marks":1}]', 'mark_points',
   'Your own questionnaire gives original data.', '自己的问卷产生原始数据。', 'pending'),
  ('q_0495_02', 's_0495', 'IGCSE', NULL, 'sv_0495_2025_2027', 'P1', 'single_choice', 2, 'original',
   'What is an advantage of random sampling?', '随机抽样的优点是什么？', '["A. it guarantees a representative sample","B. every member has an equal chance of selection","C. it is always quicker","D. it removes bias from answers"]', '["A. 保证样本有代表性","B. 每个成员被选中的机会相等","C. 总是更快","D. 消除回答中的偏差"]', 'B', 1,
   '[{"point_en":"Random sampling gives each member an equal chance of selection","point_zh":"随机抽样使每个成员被选中的机会相等","marks":1}]', '[{"point_en":"Random sampling gives each member an equal chance of selection","point_zh":"随机抽样使每个成员被选中的机会相等","marks":1}]', 'mark_points',
   'It reduces, but does not remove, sampling bias.', '它降低但不能完全消除抽样偏差。', 'pending'),
  ('q_0495_03', 's_0495', 'IGCSE', NULL, 'sv_0495_2025_2027', 'P2', 'single_choice', 3, 'original',
   'Validity in research means the study...', '研究的效度（validity）意味着该研究……', '["A. gives the same result every time","B. measures what it claims to measure","C. uses a large sample","D. is published in a journal"]', '["A. 每次结果相同","B. 测量了它声称要测量的内容","C. 使用大样本","D. 发表在期刊上"]', 'B', 1,
   '[{"point_en":"Validity is about measuring the intended concept; reliability is consistency","point_zh":"效度指测量了目标概念；信度才是一致性","marks":1}]', '[{"point_en":"Validity is about measuring the intended concept; reliability is consistency","point_zh":"效度指测量了目标概念；信度才是一致性","marks":1}]', 'mark_points',
   'Do not confuse validity with reliability.', '不要把效度与信度混淆。', 'pending'),
  ('q_0495_04', 's_0495', 'IGCSE', NULL, 'sv_0495_2025_2027', 'P2', 'single_choice', 3, 'original',
   'Which is an ethical issue in sociological research?', '社会学研究中的伦理问题是指？', '["A. choosing a topic","B. informed consent of participants","C. writing a hypothesis","D. using a table"]', '["A. 选择课题","B. 参与者知情同意","C. 写出假设","D. 使用表格"]', 'B', 1,
   '[{"point_en":"Participants must give informed consent and be protected from harm","point_zh":"参与者必须知情同意并免受伤害","marks":1}]', '[{"point_en":"Participants must give informed consent and be protected from harm","point_zh":"参与者必须知情同意并免受伤害","marks":1}]', 'mark_points',
   'Ethics covers consent, confidentiality and harm.', '伦理涵盖知情同意、保密与免受伤害。', 'pending');

-- 0511 英语（4 题骨架，含 1 道 rubric 口语题）
INSERT OR IGNORE INTO questions (id, subject_id, qualification, tier, syllabus_version_id, paper_type, question_type, difficulty, source_type, stem_en, stem_zh, options_en_json, options_zh_json, correct_answer, marks_max, mark_scheme_en_json, mark_scheme_zh_json, grading_mode, rubric_key, explanation_en, explanation_zh, status) VALUES
  ('q_0511_01', 's_0511', 'IGCSE', NULL, 'sv_0511_2025_2027', 'P1', 'single_choice', 1, 'original',
   'Read: "The museum was closed, so we visited the park instead." What did they visit?', '阅读：“博物馆关门了，所以我们改去了公园。”他们去了哪里？', '["A. the museum","B. the park","C. the library","D. nowhere"]', '["A. 博物馆","B. 公园","C. 图书馆","D. 哪里也没去"]', 'B', 1,
   '[{"point_en":"The sentence states they visited the park instead","point_zh":"句中说明他们改去了公园","marks":1}]', '[{"point_en":"The sentence states they visited the park instead","point_zh":"句中说明他们改去了公园","marks":1}]', 'mark_points', NULL,
   'The key word is instead.', '关键词是 instead。', 'pending'),
  ('q_0511_02', 's_0511', 'IGCSE', NULL, 'sv_0511_2025_2027', 'P1', 'single_choice', 1, 'original',
   'Choose the correct form: She ___ to school every day.', '选择正确形式：She ___ to school every day.', '["A. go","B. goes","C. going","D. gone"]', '["A. go","B. goes","C. going","D. gone"]', 'B', 1,
   '[{"point_en":"Third person singular present takes -s","point_zh":"第三人称单数一般现在时加 -s","marks":1}]', '[{"point_en":"Third person singular present takes -s","point_zh":"第三人称单数一般现在时加 -s","marks":1}]', 'mark_points', NULL,
   'She goes.', 'She goes。', 'pending'),
  ('q_0511_03', 's_0511', 'IGCSE', NULL, 'sv_0511_2025_2027', 'P2', 'short_answer', 2, 'original',
   'Complete the note: The trip costs $___ and starts at ___.', '补全笔记：行程费用为 ___ 美元，出发时间为 ___。', NULL, NULL, '25, 8 am', 2,
   '[{"point_en":"Correct cost value","point_zh":"费用数值正确","marks":1},{"point_en":"Correct start time","point_zh":"出发时间正确","marks":1}]', '[{"point_en":"Correct cost value","point_zh":"费用数值正确","marks":1},{"point_en":"Correct start time","point_zh":"出发时间正确","marks":1}]', 'mark_points', NULL,
   'Listen for numbers and times.', '注意听数字与时间。', 'pending'),
  ('q_0511_04', 's_0511', 'IGCSE', NULL, 'sv_0511_2025_2027', 'P3', 'essay', 3, 'original',
   'Speaking test: describe a place you enjoy visiting and explain why.', '口语测试：描述一个你喜欢去的地方并说明原因。', NULL, NULL, NULL, 40,
   NULL, NULL, 'rubric', '0511_speaking',
   'Assessed on grammar, vocabulary, development and pronunciation (0-10 each).', '按语法、词汇、内容展开与语音四个维度评分（各 0-10 分）。', 'pending');
