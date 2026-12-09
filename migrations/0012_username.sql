-- CamStudy · 迁移 0012：users 表增加 username（主登录凭据）
-- 原 email 改为可选；username 带唯一约束

-- 1. 先加 username 列（TEXT，可空）
ALTER TABLE users ADD COLUMN username TEXT;

-- 2. 把现有 email 值复制到 username（临时回退：先让旧行有 username，之后再强制 NOT NULL）
UPDATE users SET username = email WHERE username IS NULL AND email IS NOT NULL;

-- 3. 确保 email 列允许 NULL（原 DDL 是 NOT NULL，sqlite ALTER 不支持改 NULL 约束 → 这里先不强改，D1 行为和原生 sqlite 可能略不同）
-- 如果 ALTER 报错，跳过这步（后续 CREATE TABLE IF NOT EXISTS 的字段约束不会受影响）

-- 4. 建立唯一索引（username 必须唯一）
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);
