-- 0016: 创建 admin 用户（固定密码：Admin@2026camstudy）
-- PBKDF2-SHA256, 100000 iterations, salt 随机一次性生成
-- 如果 INSERT 冲突（email 已存在），则 UPDATE role = 'admin'
INSERT INTO users (id, role, username, email, name_en, name_zh, pwd_hash, pwd_salt, status, prefs_json)
VALUES (
  'usr_admin_manual',
  'admin',
  'admin',
  'admin@camstudy.local',
  'Admin',
  '管理员',
  'ec0747235cb760fa852c9872dfdc0e40f22ec7c9e37648832ea3cdf86b663e8b',
  '1c7bee94ffa6bdd2b63e626b57e28aa0',
  'active',
  '{}'
)
ON CONFLICT(email) DO UPDATE SET role = 'admin', status = 'active', updated_at = datetime('now');
