import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';

// Local UI review only. Production starts server/src/index.ts.
const port = Number(process.env.WELLLOOP_PREVIEW_PORT ?? 3001);
const file = process.env.WELLLOOP_PREVIEW_FILE ??
  fileURLToPath(new URL('../data/a-preview.json', import.meta.url));
const demoEmail = 'demo@example.test';
const timezone = 'Asia/Shanghai';
const demoUser = { id: 'demo-user', email: demoEmail };
const seed = { users: { [demoEmail]: demoUser }, sessions: {}, days: {}, operations: {} };
let state;
try {
  state = JSON.parse(readFileSync(file, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  state = seed;
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin && /^http:\/\/(localhost|127\.0\.0\.1):808[12]$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  next();
});
app.use(express.json({ limit: '10kb' }));

const ok = (res, data, status = 200) => res.status(status).json({ ok: true, data });
const fail = (res, status, code, message, details) =>
  res.status(status).json({ ok: false, error: { code, message, details } });

function save() {
  writeFileSync(file + '.tmp', JSON.stringify(state), 'utf8');
  renameSync(file + '.tmp', file);
}

const dateOf = instant => new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(instant);
const actions = [
  ['stand', '起身活动一下', 2, '09:00'],
  ['walk', '轻松走一走', 5, '13:00'],
  ['stretch', '做一组轻柔拉伸', 3, '18:00'],
];
const templates = actions.map(([actionId, title, durationMinutes, startTime]) => ({
  actionId, actionVersion: 1, title, durationMinutes, startTime, weekdays: [1, 2, 3, 4, 5, 6, 7],
  rationale: 'A03 页面预览数据', source: { title: '本机预览样例', url: 'https://example.test/' },
  reviewedAt: '2026-12-08T00:00:00.000Z',
}));
const plan = { id: 'preview-plan', version: 1, status: 'active', goalId: 'preview-goal', timezone, templates };
const preferences = {
  revision: 1, timezone, reminderLimit: 3, quietHours: null,
  availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '23:59' }],
};

function previewDay(date) {
  const saved = state.days[date] ?? {};
  return templates.map(action => {
    const id = `preview-${date}-${action.actionId}`;
    const start = Date.parse(`${date}T${action.startTime}:00+08:00`);
    return saved[id] ? structuredClone(saved[id]) : {
      id, planId: plan.id, planVersion: plan.version, action,
      scheduledAt: new Date(start).toISOString(),
      dueAt: new Date(start + action.durationMinutes * 60_000).toISOString(),
      recordRevision: 0, record: null,
    };
  });
}

app.get('/health', (_req, res) => ok(res, { service: 'wellloop-server', status: 'ok' }));

function authenticate(req, res, registration) {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || !/^[a-z0-9._+-]+@example\.test$/.test(email) || password !== 'WellLoopDemo!') {
    return fail(res, registration ? 400 : 401, registration ? 'VALIDATION_ERROR' : 'INVALID_CREDENTIALS',
      '预览仅使用 @example.test 邮箱和预览密码。');
  }
  let user = Object.hasOwn(state.users, email) ? state.users[email] : undefined;
  if (registration && user) return fail(res, 409, 'EMAIL_IN_USE', '邮箱已注册。');
  if (!registration && !user) return fail(res, 401, 'INVALID_CREDENTIALS', '测试账号不存在。');
  if (!user) state.users[email] = user = { id: randomUUID(), email };
  for (const [token, session] of Object.entries(state.sessions)) {
    if (session.user.id === user.id) delete state.sessions[token];
  }
  const sessionToken = randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const session = { sessionToken, expiresAt, user, dataGeneration: 0 };
  state.sessions[sessionToken] = session;
  save();
  return ok(res, session, registration ? 201 : 200);
}

app.post('/auth/register', (req, res) => authenticate(req, res, true));
app.post('/auth/login', (req, res) => authenticate(req, res, false));
app.use((req, res, next) => {
  const token = req.get('authorization')?.match(/^Bearer ([0-9a-f-]{36})$/)?.[1];
  const session = token ? state.sessions[token] : undefined;
  if (!session || Date.parse(session.expiresAt) <= Date.now()) {
    return fail(res, 401, 'UNAUTHENTICATED', '请重新登录。');
  }
  res.locals.session = session;
  next();
});
const demo = res => res.locals.session.user.id === demoUser.id;
app.post('/auth/logout', (_req, res) => {
  delete state.sessions[res.locals.session.sessionToken];
  save();
  ok(res, { loggedOut: true });
});
app.get('/goal', (_req, res) => ok(res, {
  goal: demo(res) ? { id: plan.goalId, goalCode: 'reduce_sedentary', status: 'active', revision: 1 } : null,
}));
app.get('/content/topics', (_req, res) => ok(res, { items: [{ code: 'reduce_sedentary', title: '减少久坐' }] }));
app.get('/preferences', (_req, res) => ok(res, { preferences: demo(res) ? preferences : null }));
app.get('/today', (req, res) => {
  const now = new Date();
  const date = req.query.date ?? dateOf(now);
  if (!Array.from({ length: 7 }, (_, index) => dateOf(new Date(now.getTime() + index * 86400000))).includes(date)) {
    return fail(res, 400, 'DATE_OUT_OF_RANGE', '预览只提供从今天起七天的安排。');
  }
  ok(res, { date, timezone, serverTime: now.toISOString(), dataGeneration: 0,
    plan: demo(res) ? plan : null, instances: demo(res) ? previewDay(date) : [] });
});
app.get('/operations/:id', (req, res) => {
  const entry = state.operations[`${res.locals.session.user.id}:${req.params.id}`];
  if (!entry) return fail(res, 404, 'OPERATION_NOT_FOUND', '没有找到该操作。');
  ok(res, entry.result);
});
app.post('/records/sync', (req, res) => {
  const { operationId, dataGeneration, instanceId, baseRevision, status, reasonCode, postponedTo, recordedAt } = req.body ?? {};
  const validReasons = [null, 'time_conflict', 'too_tired', 'forgot', 'unsuitable', 'other'];
  if (typeof operationId !== 'string' || !/^[0-9a-f-]{36}$/.test(operationId) || !Number.isSafeInteger(baseRevision) ||
      !['completed', 'skipped', 'postponed'].includes(status) || (status === 'skipped' ? !validReasons.includes(reasonCode) : reasonCode !== null) ||
      !Number.isFinite(Date.parse(recordedAt)) || (status === 'postponed' ? !Number.isFinite(Date.parse(postponedTo)) : postponedTo !== null)) {
    return fail(res, 400, 'VALIDATION_ERROR', '记录格式无效。');
  }
  if (dataGeneration !== 0) return fail(res, 409, 'DATA_GENERATION_MISMATCH', '预览数据已变更。');
  const key = `${res.locals.session.user.id}:${operationId}`;
  const fingerprint = JSON.stringify([dataGeneration, instanceId, baseRevision, status, reasonCode, postponedTo, recordedAt]);
  const existing = state.operations[key];
  if (existing) return existing.fingerprint === fingerprint
    ? ok(res, existing.result) : fail(res, 409, 'IDEMPOTENCY_CONFLICT', '同一操作编号的内容不同。');
  const now = new Date();
  const date = dateOf(now);
  const all = demo(res) ? previewDay(date) : [];
  const instance = all.find(item => item.id === instanceId);
  if (!instance) return fail(res, 404, 'NOT_FOUND', '找不到该行动。');
  if (baseRevision !== instance.recordRevision) {
    return fail(res, 409, 'REVISION_CONFLICT', '记录已更新，请核对。', { currentInstance: instance });
  }
  if (['completed', 'skipped'].includes(instance.record?.status)) {
    return fail(res, 409, 'RECORD_FINALIZED', '该行动已完成记录。', { currentInstance: instance });
  }
  if (status === 'postponed') {
    const start = Date.parse(postponedTo);
    const end = start + instance.action.durationMinutes * 60_000;
    if (start <= now.getTime() || end > Date.parse(`${date}T23:59:00+08:00`) ||
        all.some(item => item.id !== instance.id && start < Date.parse(item.dueAt) && end > Date.parse(item.scheduledAt))) {
      return fail(res, 400, 'VALIDATION_ERROR', '推迟时间不可用，请选其他时段。');
    }
    instance.scheduledAt = new Date(start).toISOString();
    instance.dueAt = new Date(end).toISOString();
  }
  instance.recordRevision++;
  instance.record = { status, reasonCode, postponedTo, recordedAt };
  (state.days[date] ??= {})[instance.id] = instance;
  const result = { operationId, instance, evidenceRevision: Object.keys(state.operations).length + 1, dataGeneration: 0 };
  state.operations[key] = { fingerprint, result };
  save();
  return ok(res, result);
});
app.use((_req, res) => fail(res, 404, 'NOT_FOUND', '预览接口不存在。'));
app.listen(port, '0.0.0.0', function () {
  console.log(`WellLoop mobile preview listening on port ${this.address().port}`);
});
