-- 草稿审核通过后记录真正写入库的 id（题/LO/词条），审核界面据此回查
ALTER TABLE import_drafts ADD COLUMN created_id TEXT;
