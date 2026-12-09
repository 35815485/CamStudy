import type {
  AuthRepository,
  CreateUserInput,
  SessionUserRow,
  UserAuthRow,
  UserProfileRow,
} from '../../ports';
import { DuplicateUsernameError, DuplicateEmailError } from '../../ports';
import { firstRow, isUniqueConstraintError, runSql } from './common';

export class D1AuthRepository implements AuthRepository {
  constructor(private readonly db: D1Database) {}

  findProfileById(id: string): Promise<UserProfileRow | null> {
    return firstRow<UserProfileRow>(
      this.db,
      'SELECT id, role, username, email, name_en, name_zh, status, prefs_json FROM users WHERE id = ?',
      [id],
    );
  }

  /** 按 username 或 email 查找（传入什么查什么） */
  findAuthByLogin(login: string): Promise<UserAuthRow | null> {
    // 含 @ → 按 email 查；否则按 username 查
    if (login.includes('@')) {
      return firstRow<UserAuthRow>(
        this.db,
        'SELECT id, role, username, email, status, pwd_hash, pwd_salt FROM users WHERE email = ?',
        [login.toLowerCase()],
      );
    }
    return firstRow<UserAuthRow>(
      this.db,
      'SELECT id, role, username, email, status, pwd_hash, pwd_salt FROM users WHERE username = ?',
      [login],
    );
  }

  async createStudent(input: CreateUserInput): Promise<void> {
    try {
      await runSql(
        this.db,
        `INSERT INTO users (id, role, username, email, name_en, name_zh, pwd_hash, pwd_salt)
         VALUES (?, 'student', ?, ?, ?, ?, ?, ?)`,
        [input.id, input.username, input.email, input.nameEn, input.nameZh, input.pwdHash, input.pwdSalt],
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        // 无法精准区分 username vs email 的唯一约束违规，先抛 username（注册时 email 可选）
        throw new DuplicateUsernameError();
      }
      throw error;
    }
  }

  createSession(tokenHash: string, userId: string, expiresAt: string): Promise<void> {
    return runSql(
      this.db,
      'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)',
      [tokenHash, userId, expiresAt],
    ).then(() => undefined);
  }

  findSessionWithUser(tokenHash: string): Promise<SessionUserRow | null> {
    return firstRow<SessionUserRow>(
      this.db,
      `SELECT u.id, u.role, u.username, u.email, u.name_en, u.name_zh, u.status, u.prefs_json, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
      [tokenHash],
    );
  }

  deleteSession(tokenHash: string): Promise<void> {
    return runSql(this.db, 'DELETE FROM sessions WHERE token = ?', [tokenHash]).then(() => undefined);
  }
}
