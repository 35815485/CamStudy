import type {
  AuthRepository,
  CreateUserInput,
  SessionUserRow,
  UserAuthRow,
  UserProfileRow,
} from '../../ports';
import { DuplicateEmailError } from '../../ports';
import { firstRow, isUniqueConstraintError, runSql } from './common';

export class D1AuthRepository implements AuthRepository {
  constructor(private readonly db: D1Database) {}

  findProfileById(id: string): Promise<UserProfileRow | null> {
    return firstRow<UserProfileRow>(
      this.db,
      'SELECT id, role, email, name_en, name_zh, status, prefs_json FROM users WHERE id = ?',
      [id],
    );
  }

  findAuthByEmail(email: string): Promise<UserAuthRow | null> {
    return firstRow<UserAuthRow>(
      this.db,
      'SELECT id, role, email, status, pwd_hash, pwd_salt FROM users WHERE email = ?',
      [email],
    );
  }

  async createStudent(input: CreateUserInput): Promise<void> {
    try {
      await runSql(
        this.db,
        `INSERT INTO users (id, role, email, name_en, name_zh, pwd_hash, pwd_salt)
         VALUES (?, 'student', ?, ?, ?, ?, ?)`,
        [input.id, input.email, input.nameEn, input.nameZh, input.pwdHash, input.pwdSalt],
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new DuplicateEmailError();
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
      `SELECT u.id, u.role, u.email, u.name_en, u.name_zh, u.status, u.prefs_json, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
      [tokenHash],
    );
  }

  deleteSession(tokenHash: string): Promise<void> {
    return runSql(this.db, 'DELETE FROM sessions WHERE token = ?', [tokenHash]).then(() => undefined);
  }
}
