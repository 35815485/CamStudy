/** 用户与会话仓储端口：对外只暴露业务语义方法，D1 只是实现之一（可移植性规范 1） */

export interface UserProfileRow {
  id: string;
  role: string;
  email: string;
  name_en: string | null;
  name_zh: string | null;
  status: string;
  prefs_json: string | null;
}

export interface UserAuthRow {
  id: string;
  role: string;
  email: string;
  status: string;
  pwd_hash: string;
  pwd_salt: string;
}

export interface SessionUserRow extends UserProfileRow {
  expires_at: string;
}

/** 邮箱唯一约束冲突：由适配器把底层错误码翻译成这个业务错误 */
export class DuplicateEmailError extends Error {
  constructor() {
    super('该邮箱已注册');
    this.name = 'DuplicateEmailError';
  }
}

export interface CreateUserInput {
  id: string;
  email: string;
  nameEn: string | null;
  nameZh: string | null;
  pwdHash: string;
  pwdSalt: string;
}

export interface AuthRepository {
  findProfileById(id: string): Promise<UserProfileRow | null>;
  findAuthByEmail(email: string): Promise<UserAuthRow | null>;
  /** 邮箱唯一约束冲突时抛错（由适配器识别底层错误码） */
  createStudent(input: CreateUserInput): Promise<void>;
  createSession(tokenHash: string, userId: string, expiresAt: string): Promise<void>;
  findSessionWithUser(tokenHash: string): Promise<SessionUserRow | null>;
  deleteSession(tokenHash: string): Promise<void>;
}
