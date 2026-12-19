import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { CleanupProof, CleanupScope, CleanupStatus, PersonalData, RecordState } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { ApiError } from '../../lib/errors.ts';
import { digest, type AuthService } from '../auth/service.ts';
import { readSettingsContext } from '../settings/service.ts';
import { operationId } from '../records/validation.ts';
import { createGuard } from './guard.ts';

const PROOF = 5 * 60000, TARGET = 15 * 60000, RETENTION = 7 * 86400000;
const scopes: CleanupScope[] = ['goal', 'preferences', 'records', 'all', 'account'];
const iso = (ms: number) => new Date(ms).toISOString();
type Row = Record<string, SQLOutputValue>;
function invalid(): never { throw new ApiError(400, 'VALIDATION_ERROR', '请核对清理范围、代次和确认信息'); }
function denied(): never { throw new ApiError(403, 'REAUTH_REQUIRED', '请重新验证身份并确认范围'); }
function unavailable(): never { throw new ApiError(503, 'CLEANUP_UNAVAILABLE', '暂时无法执行清理，请先查询任务状态'); }
function checkGeneration(actual: number, expected: number) {
  if (actual !== expected) throw new ApiError(409, 'DATA_GENERATION_MISMATCH', '数据已更新，请刷新', { dataGeneration: actual });
}
function parse(input: unknown, fields: string[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
  const b = input as Record<string, unknown>;
  const keys = ['scope', 'dataGeneration', ...fields];
  if (Object.keys(b).length !== keys.length || keys.some(k => !Object.hasOwn(b, k)) ||
    !scopes.includes(b.scope as CleanupScope) || typeof b.dataGeneration !== 'number' ||
    !Number.isSafeInteger(b.dataGeneration) || b.dataGeneration < 0) invalid();
  return { body: b, scope: b.scope as CleanupScope, generation: b.dataGeneration };
}
function view(row: Row, time: number): CleanupStatus {
  const completed = row.completed_at !== null, target = Number(row.requested_at) + TARGET;
  return {
    id: String(row.id), scope: row.scope as CleanupScope, dataGeneration: Number(row.generation),
    state: completed ? 'completed' : row.attempts ? 'retrying' : 'pending', attempts: Number(row.attempts),
    requestedAt: iso(Number(row.requested_at)), targetAt: iso(target), overdue: Number(row.completed_at ?? time) > target,
    nextAttemptAt: completed ? null : iso(Number(row.next_at)), completedAt: completed ? iso(Number(row.completed_at)) : null,
    statusExpiresAt: completed ? iso(Number(row.completed_at) + RETENTION) : null
  };
}

// External owners implement these hooks on the same connection. They do not
// open transactions or await work. Cancellation must be safe to repeat on retry.
export interface CleanupDependencies {
  read(db: DatabaseSync, userId: string, generation: number): Pick<PersonalData, 'plan' | 'autonomy'>;
  pause(db: DatabaseSync, userId: string, scope: CleanupScope): void;
  cancel(userId: string): void;
  purge(db: DatabaseSync, userId: string, scope: CleanupScope, generation: number): void;
}
interface CleanupOptions {
  guardPath?: string;
  dependencies?: CleanupDependencies;
  hasExternalServices?: boolean;
}

export function createCleanup(db: DatabaseSync, auth: AuthService, now: () => number = Date.now, options: CleanupOptions = {}) {
  const { dependencies: hooks, guardPath } = options;
  // A C-only database can be erased on its own. Never treat an unwired joint
  // database or a partially configured backend as if it only held C records.
  const needsHooks = options.hasExternalServices ||
    db.prepare("SELECT 1 FROM schema_migrations WHERE name NOT GLOB '*_C_*' LIMIT 1").get();
  function checkDependencies() {
    if (!hooks && !needsHooks) return;
    if (!hooks || [hooks.read, hooks.pause, hooks.cancel, hooks.purge].some(
      fn => typeof fn !== 'function' || fn.constructor.name === 'AsyncFunction'
    )) unavailable();
  }
  function sync(result: unknown) {
    if (result !== undefined) unavailable();
  }
  function begin(userId: string, scope: CleanupScope, generation: number) {
    const old = readSettingsContext(db, userId);
    checkGeneration(old.dataGeneration, generation - 1);
    checkDependencies();
    if (hooks && scope !== 'records') sync(hooks.pause(db, userId, scope));
    db.prepare('UPDATE users SET data_generation=? WHERE id=?').run(generation, userId);
    db.prepare('DELETE FROM cleanup_proofs WHERE user_id=?').run(userId);
    if (scope === 'account') db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  }
  // All erasure effects, including external rows, commit together. Until they
  // succeed, the durable pending job gates account access and stale deliveries.
  function purge(userId: string, scope: CleanupScope, generation: number) {
    checkDependencies();
    if (hooks) sync(hooks.purge(db, userId, scope, generation));
    for (const table of ['record_operations', 'record_outbox', 'evidence_revisions', 'evidence_invalidations']) {
      db.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(userId);
    }
    if (scope === 'goal' || scope === 'preferences') {
      // Preserve the unselected history without retaining obsolete instance identifiers.
      db.prepare('DELETE FROM records WHERE user_id=? AND data_generation<>?').run(userId, generation - 1);
      db.prepare('UPDATE records SET data_generation=?,instance_id=hex(randomblob(16)) WHERE user_id=?').run(generation, userId);
    } else {
      db.prepare('DELETE FROM records WHERE user_id=?').run(userId);
    }
    if (scope === 'all' || scope === 'goal') db.prepare('DELETE FROM goals WHERE user_id=?').run(userId);
    if (scope === 'all' || scope === 'preferences') db.prepare('DELETE FROM preferences WHERE user_id=?').run(userId);
    if (scope === 'account') {
      const user = db.prepare('SELECT email FROM users WHERE id=?').get(userId);
      if (!user) throw new Error('Missing account');
      db.prepare('DELETE FROM auth_rate_limits WHERE key_hash=?').run(digest('account:' + user.email));
      db.prepare('DELETE FROM users WHERE id=?').run(userId);
    }
  }
  function complete(id: string, userId: string, scope: CleanupScope, generation: number) {
    purge(userId, scope, generation);
    db.prepare('UPDATE cleanup_jobs SET user_id=NULL,completed_at=?,attempts=attempts+1 WHERE id=?').run(now(), id);
  }
  const guard = createGuard(db, (userId, scope, generation) => {
    // The snapshot may itself contain an earlier, interrupted job.
    const earlier = db.prepare('SELECT * FROM cleanup_jobs WHERE user_id=?').get(userId);
    if (earlier) complete(String(earlier.id), userId, earlier.scope as CleanupScope, Number(earlier.generation));
    begin(userId, scope, generation);
    purge(userId, scope, generation);
  }, guardPath);

  function attempt(id: string) {
    try {
      withTransaction(db, tx => {
        const r = tx.prepare('SELECT * FROM cleanup_jobs WHERE id=? AND completed_at IS NULL AND next_at<=?').get(id, now());
        if (!r) return;
        checkDependencies();
        if (hooks) sync(hooks.cancel(String(r.user_id)));
        complete(id, String(r.user_id), r.scope as CleanupScope, Number(r.generation));
      });
    } catch {
      // Never persist raw exceptions or user payloads. A failed attempt leaves
      // the generation fence, account lock and recovery marker in effect.
      withTransaction(db, tx => {
        const r = tx.prepare('SELECT attempts FROM cleanup_jobs WHERE id=? AND completed_at IS NULL AND next_at<=?').get(id, now());
        if (!r) return;
        const wait = Math.min(300000, 1000 * 2 ** Math.min(9, Number(r.attempts)));
        tx.prepare('UPDATE cleanup_jobs SET attempts=attempts+1,next_at=? WHERE id=?').run(now() + wait, id);
      });
    }
  }
  function maintain() {
    const time = now();
    db.prepare('DELETE FROM cleanup_proofs WHERE expires_at<=?').run(time);
    db.prepare('DELETE FROM cleanup_jobs WHERE completed_at<=?').run(time - RETENTION);
    const due = db.prepare('SELECT id FROM cleanup_jobs WHERE completed_at IS NULL AND next_at<=? ORDER BY next_at LIMIT 25').all(time);
    for (const r of due) attempt(String(r.id));
  }
  function start() {
    maintain();
    const timer = setInterval(() => {
      try { maintain(); } catch { console.error('Cleanup maintenance failed'); }
    }, 1000);
    timer.unref();
    return () => clearInterval(timer);
  }
  async function reauth(sessionToken: string, input: unknown, ip: string): Promise<CleanupProof> {
    const { body, scope, generation } = parse(input, ['password']);
    if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 128) invalid();
    const verified = await auth.verifyCurrent(sessionToken, body.password, ip);
    return withTransaction(db, tx => {
      const current = auth.authenticate(sessionToken);
      if (current.user.id !== verified.user.id) denied();
      checkDependencies();
      checkGeneration(current.dataGeneration, generation);
      const cleanupToken = randomBytes(32).toString('base64url'), requestId = randomUUID();
      const expires = Math.min(now() + PROOF, Date.parse(current.expiresAt));
      tx.prepare('DELETE FROM cleanup_proofs WHERE user_id=?').run(current.user.id);
      tx.prepare('INSERT INTO cleanup_proofs VALUES (?,?,?,?,?,?,?)')
        .run(requestId, current.user.id, digest(sessionToken), digest(cleanupToken), scope, generation, expires);
      return { requestId, cleanupToken, scope, dataGeneration: generation, expiresAt: iso(expires) };
    });
  }
  function status(id: string, token: string): CleanupStatus {
    const r = db.prepare(`SELECT * FROM cleanup_jobs WHERE id=? AND token_hash=?
      AND (completed_at IS NULL OR completed_at>?)`).get(id, digest(token), now() - RETENTION);
    if (!r) throw new ApiError(404, 'NOT_FOUND', '清理状态不存在或已过期');
    return view(r, now());
  }
  function submit(sessionToken: string, input: unknown, deleting: boolean): CleanupStatus {
    const { body, scope, generation } = parse(input, ['requestId', 'cleanupToken', 'confirm']);
    if ((scope === 'account') !== deleting || body.confirm !== true || typeof body.cleanupToken !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(body.cleanupToken)) invalid();
    const id = operationId(body.requestId, 'requestId'), token = body.cleanupToken;
    let accepted = false;
    try {
      withTransaction(db, tx => {
        // Receipt replay is read-only and uses the same capability as GET, even
        // if the account no longer exists. It never authorizes another write.
        const existing = tx.prepare('SELECT * FROM cleanup_jobs WHERE id=? AND token_hash=?').get(id, digest(token));
        if (existing) {
          if (existing.scope !== scope || existing.generation !== generation + 1)
            throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '清理请求内容不一致');
          return;
        }
        const session = auth.authenticate(sessionToken);
        const proof = tx.prepare(`SELECT * FROM cleanup_proofs WHERE request_id=? AND user_id=?
          AND session_hash=? AND token_hash=? AND scope=? AND generation=? AND expires_at>?`)
          .get(id, session.user.id, digest(sessionToken), digest(token), scope, generation, now());
        if (!proof) denied();
        const userId = session.user.id;
        const next = generation + 1;
        begin(userId, scope, next);
        const time = now();
        tx.prepare(`INSERT INTO cleanup_jobs(id,user_id,token_hash,scope,generation,requested_at,next_at)
          VALUES(?,?,?,?,?,?,?)`).run(id, userId, digest(token), scope, next, time, time);
        guard.append(userId, scope, next);
        accepted = true;
      });
      if (accepted) attempt(id);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      unavailable();
    }
    return status(id, token);
  }
  function data(token: string, offset: number): PersonalData {
    return withTransaction(db, tx => {
      const { user, dataGeneration } = auth.authenticate(token);
      checkDependencies();
      const { goal, preferences } = readSettingsContext(tx, user.id);
      const extra = hooks ? hooks.read(tx, user.id, dataGeneration) : { plan: null, autonomy: null };
      if (extra?.plan === undefined || extra.autonomy === undefined) unavailable();
      const count = tx.prepare('SELECT count(*) n FROM records WHERE user_id=? AND data_generation=?').get(user.id, dataGeneration);
      const recordCount = Number(count!.n);
      const records: RecordState[] = tx.prepare(`SELECT status,reason_code,postponed_to,recorded_at FROM records
        WHERE user_id=? AND data_generation=? ORDER BY received_at DESC,rowid DESC LIMIT 50 OFFSET ?`)
        .all(user.id, dataGeneration, offset).map(r => ({
          status: r.status as RecordState['status'], reasonCode: r.reason_code as RecordState['reasonCode'],
          postponedTo: r.postponed_to as string | null, recordedAt: String(r.recorded_at)
        }));
      return {
        user, dataGeneration, goal, preferences, plan: extra.plan, autonomy: extra.autonomy,
        records, recordCount, nextOffset: offset + records.length < recordCount ? offset + records.length : null,
        cleanup: { scopes, proofSeconds: PROOF / 1000, targetSeconds: TARGET / 1000, statusSeconds: RETENTION / 1000 }
      };
    });
  }
  return { reauth, submit, status, data, maintain, start };
}
export type CleanupService = ReturnType<typeof createCleanup>;
