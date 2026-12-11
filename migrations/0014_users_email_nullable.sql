-- 0014: 让 users.email 允许 NULL（与前端 "邮箱可选" 标签一致）
--
-- 之前的 NOT NULL 约束导致用户跳过邮箱字段时注册报：
--   NOT NULL constraint failed: users.email
--
-- 修复：SQLite 3.35+ / Cloudflare D1 支持 ALTER COLUMN ... DROP NOT NULL
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
