import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthCredentials, Session, SessionUser } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { ApiError } from '../../lib/errors.ts';
import { dummyPasswordHash, hashPassword, verifyPassword } from './password.ts';

const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;
const RATE_WINDOW = 15 * 60 * 1000;
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const unauthenticated = () => new ApiError(401, 'UNAUTHENTICATED', '请重新登录');
export interface AuthContext {
  user: SessionUser;
  dataGeneration: number;
  expiresAt: string;
}
interface UserRow { id: string; email: string; password_hash: string; data_generation: number }

export function parseCredentials(input: unknown): AuthCredentials {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError(400, 'VALIDATION_ERROR', '请输入邮箱和密码');
  }
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some(key => !['email', 'password'].includes(key)) ||
      typeof body.email !== 'string' || typeof body.password !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', '仅接受邮箱和密码');
  }
  const email = body.email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      body.password.length < 8 || body.password.length > 128) {
    throw new ApiError(400, 'VALIDATION_ERROR', '邮箱格式不正确，或密码长度不在 8–128 字符之间');
  }
  return { email, password: body.password };
}

export function createAuthService(db: DatabaseSync, now: () => number = Date.now) {
  function consumeAttempt(email: string, ip: string) {
    const time = now();
    withTransaction(db, tx => {
      tx.prepare('DELETE FROM auth_rate_limits WHERE reset_at <= ?').run(time);
      const keys = [{ key: digest(`account:${email}`), limit: 10 }, { key: digest(`ip:${ip}`), limit: 30 }];
      for (const { key, limit } of keys) {
        const row = tx.prepare('SELECT attempts, reset_at FROM auth_rate_limits WHERE key_hash = ?').get(key);
        if (row && Number(row.attempts) >= limit) {
          throw new ApiError(429, 'RATE_LIMITED', '尝试次数过多，请稍后重试', undefined,
            Math.max(1, Math.ceil((Number(row.reset_at) - time) / 1000)));
        }
      }
      for (const { key } of keys) {
        tx.prepare(`INSERT INTO auth_rate_limits VALUES (?, 1, ?)
          ON CONFLICT(key_hash) DO UPDATE SET attempts = attempts + 1`).run(key, time + RATE_WINDOW);
      }
    });
  }

  function allowAccess(userId: string) {
    if (db.prepare('SELECT 1 FROM cleanup_jobs WHERE user_id=?').get(userId)) {
      throw new ApiError(409, 'CLEANUP_PENDING', '正在清理数据，请稍后重试');
    }
  }
  function issueSession(tx: DatabaseSync, user: UserRow): Session {
    allowAccess(user.id);
    const time = now();
    const token = randomBytes(32).toString('base64url');
    tx.prepare('DELETE FROM sessions WHERE user_id = ? OR expires_at <= ?').run(user.id, time);
    tx.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(digest(token), user.id, time + SESSION_DURATION, time);
    return { sessionToken: token, expiresAt: new Date(time + SESSION_DURATION).toISOString(),
      user: { id: user.id, email: user.email }, dataGeneration: user.data_generation };
  }

  return {
    async register(input: unknown, ip: string): Promise<Session> {
      const credentials = parseCredentials(input);
      consumeAttempt(credentials.email, ip);
      const passwordHash = await hashPassword(credentials.password);
      return withTransaction(db, tx => {
        if (tx.prepare('SELECT id FROM users WHERE email = ?').get(credentials.email)) {
          throw new ApiError(409, 'EMAIL_IN_USE', '邮箱已被注册');
        }
        const user: UserRow = { id: randomUUID(), email: credentials.email,
          password_hash: passwordHash, data_generation: 0 };
        tx.prepare('INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
          .run(user.id, user.email, user.password_hash, now());
        return issueSession(tx, user);
      });
    },
    async login(input: unknown, ip: string): Promise<Session> {
      const credentials = parseCredentials(input);
      consumeAttempt(credentials.email, ip);
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(credentials.email) as unknown as UserRow | undefined;
      const valid = await verifyPassword(credentials.password, user?.password_hash ?? dummyPasswordHash);
      if (!valid || !user) throw new ApiError(401, 'INVALID_CREDENTIALS', '邮箱或密码错误');
      return withTransaction(db, tx => {
        // Re-read after the async hash: a deleted/changed account cannot receive a session.
        const current = tx.prepare('SELECT * FROM users WHERE id = ? AND password_hash = ?')
          .get(user.id, user.password_hash) as unknown as UserRow | undefined;
        if (!current) throw new ApiError(401, 'INVALID_CREDENTIALS', '邮箱或密码错误');
        return issueSession(tx, current);
      });
    },
    authenticate(token: string): AuthContext {
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw unauthenticated();
      const row = db.prepare(`SELECT u.id, u.email, u.data_generation, s.expires_at
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`)
        .get(digest(token), now());
      if (!row) throw unauthenticated();
      allowAccess(String(row.id));
      return { user: { id: String(row.id), email: String(row.email) }, dataGeneration: Number(row.data_generation),
        expiresAt: new Date(Number(row.expires_at)).toISOString() };
    },
    async verifyCurrent(token: string, password: string, ip: string) {
      const initial = this.authenticate(token);
      consumeAttempt(initial.user.email, ip);
      const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(initial.user.id);
      if (!row || !await verifyPassword(password, String(row.password_hash))) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', '当前密码错误');
      }
      // A login, logout or cleanup may have occurred while scrypt ran.
      const current = this.authenticate(token);
      if (initial.user.id !== current.user.id || current.dataGeneration !== initial.dataGeneration ||
          !db.prepare('SELECT 1 FROM users WHERE id=? AND password_hash=?').get(current.user.id, row.password_hash)) {
        throw unauthenticated();
      }
      return current;
    },
    logout(token: string): void {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(token));
    },
  };
}
export type AuthService = ReturnType<typeof createAuthService>;
