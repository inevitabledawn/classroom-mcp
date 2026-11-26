import test from 'node:test';
import { runtimeHeaders } from './runtime.js';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Journal } from './journal.js';
import { SerialQueue } from './queue.js';
import { FileFailure, publishDownload, snapshotUpload } from './files.js';
import { createService } from './service.js';
import { ApiFailure } from './service.js';
import { startService } from './service.js';
import { configFromEnv, daemonLock } from './private.js';
import type { ClassroomAdapter, Assignment, Session } from './contracts.js';

const root = () => mkdtemp(join(tmpdir(), 'classroom-test-'));
const target = { courseId: 'course', assignmentId: 'assignment' };
const session: Session = { state: 'authenticated', accountId: 'account', accountBound: true, lastAccessProof: new Date().toISOString(), browserAvailable: true };
const assignment = (): Assignment => ({
  id: target.assignmentId, courseId: target.courseId, title: 'Test', text: null, sourceUrl: null, type: 'assignment',
  deadline: { status: 'none', rawDate: null, rawTime: null, timezone: null, instant: null }, teacherAttachments: [],
  submission: { state: 'not_submitted', rawState: null, attachments: [] },
  capabilities: { download: { supported: false, reason: 'none', verification: 'unimplemented' }, upload: { supported: true, reason: null, verification: 'local_only' }, turnIn: { supported: true, reason: null, verification: 'local_only' } },
  observedAt: new Date().toISOString(),
});
const fake = (overrides: Partial<ClassroomAdapter> = {}): ClassroomAdapter => ({
  session: async () => session, login: async () => session, completeLogin: async () => session,
  courses: async () => ({ items: [], complete: true, incompletenessReason: null, observedAt: new Date().toISOString(), nextPage: null }),
  assignments: async () => ({ items: [], complete: true, incompletenessReason: null, observedAt: new Date().toISOString(), nextPage: null }),
  assignment: async () => assignment(), download: async () => ({ bytes: new Uint8Array(), contentType: null, status: 404, filename: null }),
  upload: async () => {}, turnIn: async () => {}, reconcile: async () => ({ verdict: 'succeeded' }), ...overrides,
});
const config = (dir: string) => ({ stateDir: join(dir, 'state'), uploadRoot: join(dir, 'uploads'), downloadDir: join(dir, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 });
const identity = await runtimeHeaders('student');
const req = (method: string, url: string, token = 'secret', body?: unknown, key?: string, headers: Record<string, string> = {}) => ({ method, url, headers: { ...identity, host: 'localhost:47231', authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}), ...headers }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
const waitFor = async (app: Awaited<ReturnType<typeof createService>>, id: string) => {
  for (let i = 0; i < 100; i++) {
    const result = await app.inject(req('GET', `/operations/${id}`));
    const op = result.json();
    if (['succeeded', 'failed', 'outcome_unknown'].includes(op.stage)) return op;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('operation did not finish');
};

test('HTTP rejects auth, host, origin, unknown body, and excessive body', async () => {
  const dir = await root(); const app = await createService(fake({ browserStatus: () => 'headless' }), config(dir), 'secret');
  try {
    assert.equal((await app.inject(req('GET', '/health'))).json().browser, 'headless');
    assert.equal((await app.inject(req('GET', '/health', 'wrong'))).statusCode, 401);
    assert.equal((await app.inject(req('GET', '/health', 'secret', undefined, undefined, { host: 'evil:47231' }))).statusCode, 403);
    assert.equal((await app.inject(req('GET', '/health', 'secret', undefined, undefined, { origin: 'https://evil' }))).statusCode, 403);
    const url = '/courses/course/assignments/assignment/submission/turn-in';
    assert.equal((await app.inject(req('POST', url, 'secret', { expectedState: 'not_submitted', expectedAttachmentIds: [], extra: true }, 'a'))).statusCode, 400);
    assert.equal((await app.inject(req('POST', url, 'secret', { junk: 'x'.repeat(20_000) }, 'b'))).statusCode, 413);
    assert.equal((await app.inject({ method: 'POST', url, headers: { host: 'localhost:47231', authorization: 'Bearer secret', 'idempotency-key': 'c', 'content-type': 'text/plain' }, payload: '{}' })).statusCode, 415);
  } finally { await app.close(); }
});
test('queue serializes, rejects full queue, and never starts a following job during active work', async () => {
  const q = new SerialQueue(2, 1000); let release!: () => void; let second = false;
  const first = q.run(() => new Promise<void>(resolve => { release = resolve; }));
  const next = q.run(async () => { second = true; });
  await assert.rejects(q.run(async () => {}), { code: 'queue_full' });
  await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(second, false);
  release(); await Promise.all([first, next]); assert.equal(second, true);
});
test('queued wait times out without releasing active work', async () => {
  const q = new SerialQueue(3, 20); let release!: () => void; let ran = false;
  const active = q.run(() => new Promise<void>(resolve => { release = resolve; }));
  await assert.rejects(q.run(async () => { ran = true; }), { code: 'queue_timeout' });
  assert.equal(ran, false);
  release(); await active;
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(ran, false);
});
test('active read times out its response but keeps queue ownership until completion', async () => {
  const q = new SerialQueue(3, 20); let release!: () => void; let next = false;
  const read = q.run(() => new Promise<void>(resolve => { release = resolve; }), true);
  await assert.rejects(read, { code: 'queue_timeout' });
  const later = q.run(async () => { next = true; });
  await new Promise(resolve => setTimeout(resolve, 5)); assert.equal(next, false);
  release(); await later; assert.equal(next, true);
});
test('journal replays keys, detects payload mismatch, and recovers action as unknown', async () => {
  const dir = await root(); const path = join(dir, 'operations'); const journal = new Journal(path); await journal.open();
  const request = { route: 'turn-in', target, body: { expectedState: 'not_submitted' } };
  const [a, b] = await Promise.all([journal.reserve('same', request), journal.reserve('same', request)]);
  assert.equal(a.operation.id, b.operation.id);
  await assert.rejects(journal.reserve('same', { ...request, body: {} }), { code: 'state_conflict' });
  await journal.update(a.operation, 'action_started');
  const restarted = new Journal(path); await restarted.open();
  assert.equal(restarted.get(a.operation.id)?.stage, 'outcome_unknown');
  await restarted.update(restarted.get(a.operation.id)!, 'succeeded', { result: { verdict: 'succeeded' } });
  assert.equal(restarted.get(a.operation.id)?.error, undefined);
  assert.equal((await restarted.reserve('other', request)).fresh, true);
  assert.equal((await restarted.reserve('same', request)).operation.id, a.operation.id);
  const before = await restarted.reserve('queued', { route: 'upload', body: {}, target: { courseId: 'other', assignmentId: 'other' } });
  const restartedAgain = new Journal(path); await restartedAgain.open();
  assert.equal(restartedAgain.get(before.operation.id)?.stage, 'failed');
});
test('journal fails closed on a damaged operation record instead of forgetting its key', async () => {
  const dir = await root(); const path = join(dir, 'operations'); const journal = new Journal(path); await journal.open();
  const { operation } = await journal.reserve('applied', { route: 'teacher:grade', target, body: { grade: 1 } });
  await journal.update(operation, 'action_started');
  const file = join(path, `${operation.id}.json`);
  await writeFile(file, '{not json');
  await assert.rejects(new Journal(path).open(), { code: 'journal_corrupt' });
  assert.equal(await readFile(file, 'utf8'), '{not json');
});
test('journal rejects an operation id that does not match its filename', async () => {
  const dir = await root(); const path = join(dir, 'operations'); await new Journal(path).open();
  const now = new Date().toISOString();
  await writeFile(join(path, 'evil.json'), JSON.stringify({ id: '../escape', key: 'k', request: { route: 'upload', body: {} }, stage: 'queued', createdAt: now, updatedAt: now }));
  await assert.rejects(new Journal(path).open(), { code: 'journal_corrupt' });
  await assert.rejects(readFile(join(dir, 'escape.json')), { code: 'ENOENT' });
});
test('journal rejects a mutation record without a usable target but keeps targetless reads', async () => {
  const dir = await root(); const now = new Date().toISOString();
  const base = { key: 'k', stage: 'queued', createdAt: now, updatedAt: now };
  const badId = '00000000-0000-4000-8000-000000000001';
  const badPath = join(dir, 'bad'); await new Journal(badPath).open();
  await writeFile(join(badPath, `${badId}.json`), JSON.stringify({ ...base, id: badId, request: { route: 'teacher:grade', body: {} } }));
  await assert.rejects(new Journal(badPath).open(), { code: 'journal_corrupt' });
  await writeFile(join(badPath, `${badId}.json`), JSON.stringify({ ...base, id: badId, request: { route: 'teacher:grade', target: { courseId: 'course' }, body: {} } }));
  await assert.rejects(new Journal(badPath).open(), { code: 'journal_corrupt' });
  const readId = '00000000-0000-4000-8000-000000000002';
  const readPath = join(dir, 'reads'); await new Journal(readPath).open();
  await writeFile(join(readPath, `${readId}.json`), JSON.stringify({ ...base, id: readId, stage: 'succeeded', request: { route: `reconcile:${badId}`, body: {} } }));
  const reopened = new Journal(readPath); await reopened.open();
  assert.equal(reopened.get(readId)?.stage, 'succeeded');
});
test('pending upload preparation reserves target before a later turn-in can start', async () => {
  const dir = await root(); const journal = new Journal(join(dir, 'journal')); await journal.open();
  const upload = await journal.reserve('upload', { route: 'upload', target, body: { relativePath: 'work.pdf' } });
  assert.equal(upload.operation.stage, 'queued');
  await assert.rejects(journal.reserve('turn-in', { route: 'turn-in', target, body: {} }), { code: 'state_conflict' });
  await journal.update(upload.operation, 'failed');
  assert.equal((await journal.reserve('turn-in', { route: 'turn-in', target, body: {} })).fresh, true);
});
test('daemon lock release does not unlink a replacement lock from same PID', async () => {
  const dir = await root(); const unlock = await daemonLock(dir);
  const path = join(dir, 'daemon.lock');
  await writeFile(path, JSON.stringify({ pid: process.pid, nonce: 'replacement' }), { mode: 0o600 });
  await unlock();
  assert.equal(JSON.parse(await readFile(path, 'utf8')).nonce, 'replacement');
});
test('upload snapshot rejects traversal and symlink, preserves bytes, and enforces limit', async () => {
  const dir = await root(); const uploads = join(dir, 'uploads'); await mkdir(uploads);
  await writeFile(join(uploads, 'safe.txt'), 'hello');
  await symlink(join(dir, 'outside'), join(uploads, 'link'));
  await assert.rejects(snapshotUpload(uploads, '../outside', join(dir, 'private'), 100), { code: 'invalid_path' });
  await assert.rejects(snapshotUpload(uploads, 'link', join(dir, 'private'), 100), { code: 'invalid_path' });
  await assert.rejects(snapshotUpload(uploads, 'safe.txt', join(dir, 'private'), 2), { code: 'file_too_large' });
  const copy = await snapshotUpload(uploads, 'safe.txt', join(dir, 'private'), 100);
  assert.equal(await readFile(copy.path, 'utf8'), 'hello'); assert.equal(copy.size, 5);
});
test('upload journals its baseline before the browser action and retains uncertain outcome', async () => {
  const dir = await root(); const uploads = join(dir, 'uploads'); await mkdir(uploads);
  await writeFile(join(uploads, 'work.pdf'), '%PDF-test');
  const current = assignment();
  current.submission.attachments = [{ id: 'prior-id', name: 'prior.pdf', sourceUrl: null, kind: 'drive_binary', owner: 'student', mimeType: null, availableDownloadFormats: [], unavailableReason: null }];
  let baseline: string[] | undefined;
  const app = await createService(fake({ assignment: async () => current,
    upload: async (_target, _path, _name, before, record) => { baseline = before; await record('file_selected'); },
    reconcile: async op => { assert.deepEqual(op.beforeAttachmentIds, ['prior-id']); assert.equal(op.uploadPhase, 'file_selected'); return { verdict: 'unknown' }; },
  }), config(dir), 'secret');
  try {
    const response = await app.inject(req('POST', '/courses/course/assignments/assignment/submission/attachments', 'secret', { relativePath: 'work.pdf' }, 'upload-baseline'));
    assert.equal(response.statusCode, 202);
    const result = await waitFor(app, response.json().operationId);
    assert.deepEqual(baseline, ['prior-id']); assert.equal(result.stage, 'outcome_unknown');
  } finally { await app.close(); }
});
test('turn-in set comparison, empty guard, already submitted, and unknown outcome', async () => {
  const dir = await root(); let clicks = 0; let current = assignment();
  const app = await createService(fake({ assignment: async () => current, turnIn: async () => { clicks++; }, reconcile: async () => ({ verdict: 'unknown' }) }), config(dir), 'secret');
  const url = '/courses/course/assignments/assignment/submission/turn-in';
  const post = async (key: string, body: unknown) => { const r = await app.inject(req('POST', url, 'secret', body, key)); return r.json().operationId as string; };
  try {
    let id = await post('empty', { expectedState: 'not_submitted', expectedAttachmentIds: [] });
    assert.equal((await waitFor(app, id)).stage, 'failed'); assert.equal(clicks, 0);
    id = await post('allowed', { expectedState: 'not_submitted', expectedAttachmentIds: [], allowEmpty: true });
    assert.equal((await waitFor(app, id)).stage, 'outcome_unknown'); assert.equal(clicks, 1);
    const conflict = await app.inject(req('POST', url, 'secret', { expectedState: 'not_submitted', expectedAttachmentIds: [], allowEmpty: true }, 'new'));
    assert.equal(conflict.statusCode, 409);
    assert.equal((await post('allowed', { expectedState: 'not_submitted', expectedAttachmentIds: [], allowEmpty: true })), id);
  } finally { await app.close(); }
});
test('definitive failed readback ends failed rather than outcome_unknown', async () => {
  const dir = await root();
  const app = await createService(fake({ reconcile: async () => ({ verdict: 'failed', evidence: 'fresh_state' }) }), config(dir), 'secret');
  try {
    const request = await app.inject(req('POST', '/courses/course/assignments/assignment/submission/turn-in', 'secret',
      { expectedState: 'not_submitted', expectedAttachmentIds: [], allowEmpty: true }, 'verified-failure'));
    const result = await waitFor(app, request.json().operationId);
    assert.equal(result.stage, 'failed'); assert.equal(result.error.code, 'state_conflict');
  } finally { await app.close(); }
});
test('configured filesystem roots must be absolute for daemon and LaunchAgent', () => {
  for (const key of ['CLASSROOM_STATE_DIR', 'CLASSROOM_UPLOAD_ROOT', 'CLASSROOM_DOWNLOAD_DIR'])
    assert.throws(() => configFromEnv({ [key]: 'relative' }), /absolute/);
});
test('turn-in compares attachment IDs as a set and recognizes already submitted before capability', async () => {
  const dir = await root(); let clicks = 0; const current = assignment();
  const student = (id: string) => ({ id, name: id, sourceUrl: null, kind: 'drive_binary' as const, owner: 'student' as const, mimeType: null, availableDownloadFormats: [] as [], unavailableReason: 'none' });
  current.submission.attachments = [student('b'), student('a')];
  const app = await createService(fake({ assignment: async () => current, turnIn: async () => { clicks++; } }), config(dir), 'secret');
  const url = '/courses/course/assignments/assignment/submission/turn-in';
  try {
    const first = await app.inject(req('POST', url, 'secret', { expectedState: 'not_submitted', expectedAttachmentIds: ['a', 'b'] }, 'set'));
    assert.equal((await waitFor(app, first.json().operationId)).stage, 'succeeded'); assert.equal(clicks, 1);
    current.submission.state = 'submitted'; current.capabilities.turnIn.supported = false;
    const second = await app.inject(req('POST', url, 'secret', { expectedState: 'submitted', expectedAttachmentIds: ['a', 'b'] }, 'done'));
    assert.equal((await waitFor(app, second.json().operationId)).result.code, 'already_submitted'); assert.equal(clicks, 1);
  } finally { await app.close(); }
});
test('manual login leaves session inspectable and blocks later browser reads until completion', async () => {
  const dir = await root(); let reads = 0;
  const app = await createService(fake({ login: async () => ({ ...session, state: 'login_required', accountBound: false, accountId: null, lastAccessProof: null }), courses: async () => { reads++; return { items: [], complete: true, incompletenessReason: null, observedAt: new Date().toISOString(), nextPage: null }; } }), config(dir), 'secret');
  try {
    const login = await app.inject(req('POST', '/session/login', 'secret', {}, 'login'));
    await waitFor(app, login.json().operationId);
    assert.equal((await app.inject(req('GET', '/session'))).statusCode, 200);
    assert.equal((await app.inject(req('GET', '/courses'))).statusCode, 409); assert.equal(reads, 0);
    const replay = await app.inject(req('POST', '/session/login', 'secret', {}, 'login'));
    assert.equal(replay.json().operationId, login.json().operationId);
    const complete = await app.inject(req('POST', '/session/login/complete', 'secret', {}, 'complete'));
    await waitFor(app, complete.json().operationId);
    assert.equal((await app.inject(req('GET', '/courses'))).statusCode, 200); assert.equal(reads, 1);
  } finally { await app.close(); }
});
test('failed manual login completion releases the read gate without claiming success', async () => {
  const dir = await root(); let reads = 0;
  const app = await createService(fake({
    login: async () => ({ ...session, state: 'login_required', accountBound: false, accountId: null, lastAccessProof: null }),
    completeLogin: async () => { throw new ApiFailure('singleton_lock_held', 503); },
    courses: async () => { reads++; return { items: [], complete: true, incompletenessReason: null, observedAt: new Date().toISOString(), nextPage: null }; },
  }), config(dir), 'secret');
  try {
    const login = await app.inject(req('POST', '/session/login', 'secret', {}, 'login'));
    await waitFor(app, login.json().operationId);
    assert.equal((await app.inject(req('GET', '/courses'))).statusCode, 409);
    const complete = await app.inject(req('POST', '/session/login/complete', 'secret', {}, 'complete'));
    const operation = await waitFor(app, complete.json().operationId);
    assert.equal(operation.stage, 'failed');
    assert.equal(operation.error?.code, 'singleton_lock_held');
    assert.equal((await app.inject(req('GET', '/session'))).statusCode, 200);
    assert.equal((await app.inject(req('GET', '/courses'))).statusCode, 200);
    assert.equal(reads, 1);
  } finally { await app.close(); }
});
test('login wait reports native liveness without starting a browser session', async () => {
  const dir = await root(); let native = true; let sessions = 0;
  const app = await createService(fake({
    session: async () => { sessions++; return session; },
    login: async () => ({ ...session, state: 'login_required', accountBound: false, accountId: null, lastAccessProof: null }),
    completeLogin: async () => session,
    loginState: () => ({ nativeAlive: native }),
  }), config(dir), 'secret');
  try {
    const login = await app.inject(req('POST', '/session/login', 'secret', {}, 'login'));
    await waitFor(app, login.json().operationId);
    assert.equal(sessions, 0, 'login must not start a browser session probe');
    const pending = await app.inject(req('GET', '/session/login/wait?waitSeconds=0'));
    assert.deepEqual(pending.json(), { pending: true, nativeAlive: true, finished: false });
    assert.equal(sessions, 0);
    const waiting = app.inject(req('GET', '/session/login/wait?waitSeconds=2'));
    setTimeout(() => { native = false; }, 100);
    const closed = await waiting;
    assert.deepEqual(closed.json(), { pending: true, nativeAlive: false, finished: false });
    assert.equal(sessions, 0);
  } finally { await app.close(); }
});
test('login finish page is token-gated and signals completion without bearer auth', async () => {
  const dir = await root(); let finished = false;
  const valid = 'a'.repeat(64);
  const app = await createService(fake({
    login: async () => ({ ...session, state: 'login_required', accountBound: false, accountId: null, lastAccessProof: null }),
    completeLogin: async () => session,
    loginState: () => ({ nativeAlive: true, finished }),
    finishLogin: token => { if (token !== valid) return false; finished = true; return true; },
  }), { ...config(dir), role: 'teacher' }, 'secret');
  const local = (method: string, url: string, payload?: unknown) => app.inject({ method: method as 'GET' | 'POST', url, headers: { host: 'localhost:47231', ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  try {
    assert.equal((await local('GET', '/session/login/finish')).statusCode, 200);
    assert.match((await local('GET', '/session/login/finish')).body, /Finish teacher sign-in/);
    assert.equal((await app.inject({ method: 'POST', url: '/session/login/finish', headers: { host: 'evil:47231', 'content-type': 'application/json' }, payload: JSON.stringify({ token: valid }) })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/session/login/finish', headers: { host: 'localhost:47231', origin: 'https://evil.example', 'content-type': 'application/json' }, payload: JSON.stringify({ token: valid }) })).statusCode, 403);
    assert.equal((await local('POST', '/session/login/finish', { token: 'b'.repeat(64) })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/session/login/finish', headers: { host: 'localhost:47231', origin: 'http://127.0.0.1:47231', 'content-type': 'application/json' }, payload: JSON.stringify({ token: valid }) })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/session/login/signal-finish', headers: { host: 'localhost:47231', 'content-type': 'application/json' }, payload: '{}' })).statusCode, 401);
    assert.equal((await app.inject({ method: 'POST', url: '/session/login/finish', headers: { host: 'localhost:47231', origin: 'http://localhost:47231', 'content-type': 'application/json' }, payload: JSON.stringify({ token: valid }) })).statusCode, 200);
    assert.deepEqual((await app.inject({ method: 'GET', url: '/session/login/wait?waitSeconds=0', headers: { host: 'localhost:47231', authorization: 'Bearer secret' } })).json(), { pending: false, nativeAlive: true, finished: true });
  } finally { await app.close(); }
});
test('read admitted behind login checks mode again when it reaches browser queue', async () => {
  const dir = await root(); let release!: () => void; let entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const app = await createService(fake({ session: async () => { entered(); await gate; return session; }, login: async () => ({ ...session, state: 'login_required', accountBound: false, accountId: null, lastAccessProof: null }) }), config(dir), 'secret');
  try {
    const active = app.inject(req('GET', '/session'));
    await started;
    const login = await app.inject(req('POST', '/session/login', 'secret', {}, 'login'));
    const read = app.inject(req('GET', '/courses'));
    release(); await active; await waitFor(app, login.json().operationId);
    assert.equal((await read).statusCode, 409);
  } finally { release(); await app.close(); }
});
test('reconcile replay returns its receipt after original outcome resolves', async () => {
  const dir = await root(); let verdict: 'unknown' | 'succeeded' = 'unknown';
  const app = await createService(fake({ reconcile: async () => ({ verdict }) }), config(dir), 'secret');
  const url = '/courses/course/assignments/assignment/submission/turn-in';
  try {
    const original = await app.inject(req('POST', url, 'secret', { expectedState: 'not_submitted', expectedAttachmentIds: [], allowEmpty: true }, 'original'));
    const id = original.json().operationId;
    assert.equal((await waitFor(app, id)).stage, 'outcome_unknown');
    verdict = 'succeeded';
    const route = `/operations/${id}/reconcile`;
    const first = await app.inject(req('POST', route, 'secret', {}, 'reconcile-one'));
    assert.equal((await waitFor(app, first.json().operationId)).stage, 'succeeded');
    const replay = await app.inject(req('POST', route, 'secret', {}, 'reconcile-one'));
    assert.equal(replay.json().operationId, first.json().operationId);
    const later = await app.inject(req('POST', route, 'secret', {}, 'reconcile-two'));
    assert.equal((await waitFor(app, later.json().operationId)).stage, 'failed');
  } finally { await app.close(); }
});
test('service close drains an active action before releasing daemon lock', async () => {
  const dir = await root(); const cfg = { ...config(dir), port: 0 };
  let release!: () => void; let entered!: () => void; let adapterClosed = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const server = await startService(fake({ turnIn: async () => { entered(); await gate; }, close: async () => { adapterClosed = true; } }), cfg);
  try {
    const token = await readFile(join(cfg.stateDir, 'token'), 'utf8');
    const url = '/courses/course/assignments/assignment/submission/turn-in';
    const post = await server.app.inject(req('POST', url, token, { expectedState: 'not_submitted', expectedAttachmentIds: [], allowEmpty: true }, 'active', { host: 'localhost:0' }));
    assert.equal(post.statusCode, 202); await started;
    let closed = false;
    const closing = server.close().then(() => { closed = true; });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(closed, false); assert.equal(adapterClosed, false);
    await assert.rejects(daemonLock(cfg.stateDir), { code: 'EEXIST' });
    release(); await closing;
    assert.equal(adapterClosed, true);
    const unlock = await daemonLock(cfg.stateDir); await unlock();
  } finally { release(); }
});
test('service close releases daemon coordination lock even when adapter close fails', async () => {
  const dir = await root(); const cfg = { ...config(dir), port: 0 };
  const server = await startService(fake({ close: async () => { throw new Error('native_owner_still_live'); } }), cfg);
  await assert.rejects(server.close(), /native_owner_still_live/);
  const unlock = await daemonLock(cfg.stateDir); await unlock();
});
test('download rejects login HTML and bad signatures; publishes unique files', async () => {
  const dir = await root(); const data = (bytes: string, contentType = 'application/pdf') => ({ bytes: Buffer.from(bytes), status: 200, contentType, filename: null });
  const attachment = { id: 'a', owner: 'teacher' as const, name: 'x.pdf', sourceUrl: null, kind: 'drive_binary' as const, mimeType: 'application/pdf', availableDownloadFormats: ['original' as const], unavailableReason: null };
  await assert.rejects(publishDownload(data('<html>Sign in</html>', 'text/html'), attachment, 'original', dir), { code: 'download_login_or_error' });
  await assert.rejects(publishDownload(data('Sign in to Google', 'text/html'), attachment, 'original', dir), { code: 'download_login_or_error' });
  const htmlSource = { ...attachment, name: 'notes.html', kind: 'html' as const, mimeType: 'text/html' };
  const legitimate = await publishDownload(data('A plain page mentioning login', 'text/html'), htmlSource, 'original', dir);
  assert.equal(legitimate.size, 29);
  await assert.rejects(publishDownload(data('garbage'), attachment, 'pdf', dir), { code: 'invalid_pdf' });
  const png = { ...attachment, name: 'image.png', mimeType: 'image/png' };
  await assert.rejects(publishDownload(data('not a png', 'image/png'), png, 'original', dir), { code: 'invalid_png' });
  await assert.rejects(publishDownload({ ...data('not a png', 'image/png'), status: null }, png, 'original', dir), { code: 'download_http_error' });
  const browserPng = await publishDownload({ bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]), status: null, browserDownloadCompleted: true, contentType: null, filename: 'image.png' }, png, 'original', dir);
  assert.equal(browserPng.size, 9);
  const jpeg = { ...attachment, name: 'image.jpg', mimeType: 'image/jpeg' };
  await assert.rejects(publishDownload({ ...data('not a jpeg'), contentType: 'image/jpeg' }, jpeg, 'original', dir), { code: 'invalid_jpeg' });
  const colonName = { ...png, name: 'Лекція: фото.png' };
  const colon = await publishDownload({ bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]), status: null, browserDownloadCompleted: true, contentType: null, filename: 'Лекція_ фото.png' }, colonName, 'original', dir);
  assert.equal(colon.originalFilename, 'Лекція: фото.png');
  assert.equal(colon.localFilename, 'Лекція_ фото.png');
  const plain = { ...attachment, name: 'notes.txt', mimeType: 'text/plain' };
  assert.equal((await publishDownload(data('plain text', 'text/plain'), plain, 'original', dir)).size, 10);
  const one = await publishDownload(data('%PDF-abc'), attachment, 'original', dir);
  const two = await publishDownload(data('%PDF-abc'), attachment, 'original', dir);
  assert.notEqual(one.path, two.path); assert.equal(one.size, 8);
  assert.equal(two.localFilename, 'x (1).pdf');
});
