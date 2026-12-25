-- 词条导入/添加的原始顺序：导入时按原始文件顺序重写本次词条的 import_seq。
-- 旧数据用 rowid（插入顺序）回填。
ALTER TABLE vocabulary ADD COLUMN import_seq INTEGER;
UPDATE vocabulary SET import_seq = rowid WHERE import_seq IS NULL;
