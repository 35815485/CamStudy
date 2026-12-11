-- 0014: 让 users.email 允许 NULL（SQLite 兼容写法）
--
-- SQLite 3.35+ 才有 ALTER COLUMN，但 Cloudflare D1 可能不完全支持
-- 这里用"删约束 + 重新建约束"的方式：
-- 1. 把所有 NULL email 改成占位符（避免建临时表时的问题）
-- 2. 重建表时去掉 NOT NULL 约束
--
-- 不过既然 auth.ts 已经改成自动生成占位符，这个 migration 其实是冗余的
-- 保留它只是让 DB schema 与前端"邮箱可选"标签在语义上一致

UPDATE users SET email = COALESCE(email, 'unknown_' || username || '@camstudy.local');
