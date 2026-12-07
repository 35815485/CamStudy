-- 0820 阶段 1 补丁：为题目建立 LO 关联
-- questions 表按 SPEC 没有 lo_id 字段，阶段 1 用 source_ref 记录所属 LO 编号（如 0580.1.1），
-- 供 GET /los/:id/questions 关联查询；阶段 2 若新增映射表再迁移。

UPDATE questions SET source_ref = '0580.1.1' WHERE id IN ('q_0580_01','q_0580_02','q_0580_03','q_0580_05','q_0580_06','q_0580_07','q_0580_08');
UPDATE questions SET source_ref = '0580.1.3' WHERE id = 'q_0580_04';

UPDATE questions SET source_ref = '0625.1.1' WHERE id = 'q_0625_02';
UPDATE questions SET source_ref = '0625.1.2' WHERE id = 'q_0625_06';
UPDATE questions SET source_ref = '0625.1.3' WHERE id IN ('q_0625_01','q_0625_03','q_0625_04','q_0625_05','q_0625_07','q_0625_08');

UPDATE questions SET source_ref = '0610.1.1' WHERE id IN ('q_0610_01','q_0610_04','q_0610_05','q_0610_06','q_0610_08');
UPDATE questions SET source_ref = '0610.1.2' WHERE id = 'q_0610_02';
UPDATE questions SET source_ref = '0610.1.3' WHERE id IN ('q_0610_03','q_0610_07');

UPDATE questions SET source_ref = '0620.1.1' WHERE id IN ('q_0620_01','q_0620_04','q_0620_05','q_0620_06');
UPDATE questions SET source_ref = '0620.1.2' WHERE id IN ('q_0620_02','q_0620_07');
UPDATE questions SET source_ref = '0620.1.3' WHERE id IN ('q_0620_03','q_0620_08');

UPDATE questions SET source_ref = '0606.1.1' WHERE id IN ('q_0606_01','q_0606_04');
UPDATE questions SET source_ref = '0606.1.2' WHERE id IN ('q_0606_02','q_0606_03');

UPDATE questions SET source_ref = '0460.1.1' WHERE id IN ('q_0460_01','q_0460_04');
UPDATE questions SET source_ref = '0460.1.2' WHERE id IN ('q_0460_02','q_0460_03');

UPDATE questions SET source_ref = '0495.1.1' WHERE id = 'q_0495_01';
UPDATE questions SET source_ref = '0495.1.2' WHERE id IN ('q_0495_02','q_0495_03','q_0495_04');

UPDATE questions SET source_ref = '0511.1.1' WHERE id IN ('q_0511_01','q_0511_02','q_0511_03');
UPDATE questions SET source_ref = '0511.1.2' WHERE id = 'q_0511_04';
