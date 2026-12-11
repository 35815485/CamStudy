-- 0015: 把 seedadmin007 升级为 admin（用于手动测试 admin 功能）
-- 幂等：用户不存在则跳过
UPDATE users SET role = 'admin' WHERE username = 'seedadmin007';
