-- 词汇自定义分类：管理后台「自定义导入词汇」可新建分类，词条可空
--
-- category 列已建在 0001_init.sql 的 vocabulary 表里；
-- 这里只补索引，避免在已有该列的库上重复 ALTER。
CREATE INDEX IF NOT EXISTS idx_vocabulary_category ON vocabulary (category);
