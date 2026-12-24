-- CamStudy · 迁移 0012：users 表 username 回填 + 唯一索引
--
-- username 列已建在 0001_init.sql 的 users 表里（CREATE TABLE 时直接带上）。
-- 这样新库直接有该列，已存在该列的旧库也不会再执行 ALTER 而报 duplicate column。

-- 1. 把现有 email 值复制到 username（旧行没有 username 时）
UPDATE users SET username = email WHERE username IS NULL AND email IS NOT NULL;

-- 2. 建立唯一索引（username 必须唯一）
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);
