/** 用户与会话仓储端口：对外只暴露业务语义方法，D1 只是实现之一（可移植性规范 1） */

export interface UserProfileRow {
  id: string;
  role: string;
  username: string;
  email: string | null;
  name_en: string | null;
  name_zh: string | null;
  status: string;
  prefs_json: string | null;
}

export interface UserAuthRow {
  id: string;
  role: string;
  username: string;
  email: string | null;
  status: string;
  pwd_hash: string;
  pwd_salt: string;
}

export interface SessionUserRow extends UserProfileRow {
  expires_at: string;
}

/** 用户名/邮箱唯一约束冲突：由适配器把底层错误码翻译成这个业务错误 */
export class DuplicateUsernameError extends Error {
  constructor() {
    super('该用户名已注册');
    this.name = 'DuplicateUsernameError';
  }
}
export class DuplicateEmailError extends Error {
  constructor() {
    super('该邮箱已注册');
    this.name = 'DuplicateEmailError';
  }
}

export interface CreateUserInput {
  id: string;
  username: string;
  email: string | null;
  nameEn: string | null;
  nameZh: string | null;
  pwdHash: string;
  pwdSalt: string;
}

export interface AuthRepository {
  findProfileById(id: string): Promise<UserProfileRow | null>;
  /** 按 username 查找；也兼容 email 查找（auth 路由先判断是否含 @ 再调用） */
  findAuthByLogin(login: string): Promise<UserAuthRow | null>;
  /** 用户名唯一约束冲突时抛错（由适配器识别底层错误码） */
  createStudent(input: CreateUserInput): Promise<void>;
  createSession(tokenHash: string, userId: string, expiresAt: string): Promise<void>;
  findSessionWithUser(tokenHash: string): Promise<SessionUserRow | null>;
  deleteSession(tokenHash: string): Promise<void>;
}
