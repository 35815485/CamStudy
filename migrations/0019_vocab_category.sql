-- 词汇自定义分类：管理后台「自定义导入词汇」可新建分类，词条可空
ALTER TABLE vocabulary ADD COLUMN category TEXT;
CREATE INDEX IF NOT EXISTS idx_vocabulary_category ON vocabulary (category);
