import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createService } from './service.js';
import { ApiFailure } from './service.js';
import { privateToken } from './private.js';
import type { ClassroomAdapter, Session } from './contracts.js';

const cli = resolve('dist/cli.js');
const run = promisify(execFile);
const macOnly = process.platform !== 'darwin';

test('teacher login completes automatically after the native window closes without Enter', { skip: macOnly }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-login-auto-'));
  const config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 0,
    maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000, role: 'teacher' as const };
  const authenticated: Session = { state: 'authenticated', accountId: 'account', accountBound: true, lastAccessProof: new Date().toISOString(), browserAvailable: true };
  let ready = false;
  let nativeAlive = false;
  const unavailable = async (): Promise<never> => { throw new Error('unexpected_call'); };
  const adapter = {
    session: async () => ready ? authenticated : { ...authenticated, state: 'login_required', accountId: null, accountBound: false, lastAccessProof: null },
    login: async () => {
      nativeAlive = true;
      setTimeout(() => { nativeAlive = false; }, 200);
      return { ...authenticated, state: 'login_required', accountId: null, accountBound: false, lastAccessProof: null };
    },
    completeLogin: async () => { ready = true; nativeAlive = false; return authenticated; },
    loginState: () => ({ nativeAlive, finished: false }),
    teacherCourses: async () => ({ items: [{ id: 'course', title: 'Synthetic course', sourceUrl: 'https://classroom.google.com/c/course', observedAt: new Date().toISOString() }], complete: false, incompletenessReason: 'fixture', observedAt: new Date().toISOString(), nextPage: null }),
    courses: unavailable, assignments: unavailable, assignment: unavailable, download: unavailable, upload: unavailable, turnIn: unavailable, reconcile: unavailable,
  } as unknown as ClassroomAdapter;
  const app = await createService(adapter, config, await privateToken(config.stateDir));
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    config.port = (app.server.address() as { port: number }).port;
    const { stdout, stderr } = await run(process.execPath, [cli, 'login'], { cwd: '/', timeout: 15_000,
      env: { ...process.env, CLASSROOM_ROLE: 'teacher', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port), CLASSROOM_DOWNLOAD_DIR: config.downloadDir } });
    assert.equal(stderr, '');
    assert.match(stdout, /Classroom: verified/);
    assert.match(stdout, /Drive: not verified/);
    assert.doesNotMatch(stdout, /Press Enter/);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('teacher CLI exits nonzero when completion fails instead of printing success', { skip: macOnly }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-login-failed-'));
  const config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 0,
    maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000, role: 'teacher' as const };
  const unauthenticated: Session = { state: 'login_required', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true };
  let nativeAlive = false;
  const unavailable = async (): Promise<never> => { throw new Error('unexpected_call'); };
  const adapter = {
    session: async () => unauthenticated,
    login: async () => { nativeAlive = true; setTimeout(() => { nativeAlive = false; }, 100); return unauthenticated; },
    completeLogin: async () => { throw new ApiFailure('singleton_lock_held', 503); },
    loginState: () => ({ nativeAlive, finished: false }),
    courses: unavailable, assignments: unavailable, assignment: unavailable, download: unavailable, upload: unavailable, turnIn: unavailable, reconcile: unavailable,
  } as unknown as ClassroomAdapter;
  const app = await createService(adapter, config, await privateToken(config.stateDir));
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    config.port = (app.server.address() as { port: number }).port;
    let failure: { code?: number; stdout?: string; stderr?: string } | undefined;
    try {
      await run(process.execPath, [cli, 'login'], { cwd: '/', timeout: 15_000,
        env: { ...process.env, CLASSROOM_ROLE: 'teacher', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port), CLASSROOM_DOWNLOAD_DIR: config.downloadDir } });
    } catch (error) { failure = error as typeof failure; }
    assert.ok(failure, 'login must exit nonzero');
    assert.equal(failure.code, 1);
    assert.match(String(failure.stdout), /"stage": "failed"/);
    assert.doesNotMatch(String(failure.stdout), /Classroom: verified/);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('teacher status distinguishes account session from verified teacher content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-status-empty-'));
  const config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 0,
    maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000, role: 'teacher' as const };
  const authenticated: Session = { state: 'authenticated', accountId: 'account', accountBound: true, lastAccessProof: new Date().toISOString(), browserAvailable: true };
  const unavailable = async (): Promise<never> => { throw new Error('unexpected_call'); };
  const adapter = {
    session: async () => authenticated,
    login: unavailable, completeLogin: unavailable,
    loginState: () => ({ nativeAlive: false, finished: false }),
    teacherCourses: async () => ({ items: [], complete: false, incompletenessReason: 'fixture', observedAt: new Date().toISOString(), nextPage: null }),
    courses: unavailable, assignments: unavailable, assignment: unavailable, download: unavailable, upload: unavailable, turnIn: unavailable, reconcile: unavailable,
  } as unknown as ClassroomAdapter;
  const app = await createService(adapter, config, await privateToken(config.stateDir));
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    config.port = (app.server.address() as { port: number }).port;
    const { stdout } = await run(process.execPath, [cli, 'status'], { cwd: '/', timeout: 15_000,
      env: { ...process.env, CLASSROOM_ROLE: 'teacher', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port), CLASSROOM_DOWNLOAD_DIR: config.downloadDir } });
    const output = JSON.parse(stdout);
    assert.equal(output.readiness.classroom, 'unverified');
    assert.equal(output.readiness.classroomReason, 'no_visible_teaching_courses');
    assert.equal(output.readiness.drive, 'unverified');
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('status and login attach to a live native window without a generic session probe', { skip: macOnly }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-login-attach-'));
  const config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 0,
    maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000, role: 'teacher' as const };
  const authenticated: Session = { state: 'authenticated', accountId: 'account', accountBound: true, lastAccessProof: new Date().toISOString(), browserAvailable: true };
  let nativeAlive = true;
  let finished = false;
  let allowSession = false;
  const unavailable = async (): Promise<never> => { throw new Error('unexpected_call'); };
  const adapter = {
    session: async () => { if (!allowSession) throw new Error('unexpected_session_probe'); return authenticated; },
    login: async () => ({ ...authenticated, state: 'login_required', accountId: null, accountBound: false, lastAccessProof: null }),
    completeLogin: async () => { allowSession = true; nativeAlive = false; finished = false; return authenticated; },
    loginState: () => ({ nativeAlive, finished }),
    teacherCourses: async () => ({ items: [{ id: 'course', title: 'Synthetic course', sourceUrl: 'https://classroom.google.com/c/course', observedAt: new Date().toISOString() }], complete: false, incompletenessReason: 'fixture', observedAt: new Date().toISOString(), nextPage: null }),
    courses: unavailable, assignments: unavailable, assignment: unavailable, download: unavailable, upload: unavailable, turnIn: unavailable, reconcile: unavailable,
  } as unknown as ClassroomAdapter;
  const app = await createService(adapter, config, await privateToken(config.stateDir));
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    config.port = (app.server.address() as { port: number }).port;
    const env = { ...process.env, CLASSROOM_ROLE: 'teacher', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port), CLASSROOM_DOWNLOAD_DIR: config.downloadDir };
    const status = JSON.parse((await run(process.execPath, [cli, 'status'], { cwd: '/', timeout: 15_000, env })).stdout);
    assert.equal(status.readiness.classroom, 'login_pending');
    finished = true;
    const { stdout } = await run(process.execPath, [cli, 'login'], { cwd: '/', timeout: 15_000, env });
    assert.match(stdout, /Classroom: verified/);
    assert.doesNotMatch(stdout, /Press Enter/);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('login --finish completes an owned live window without starting a second login', { skip: macOnly }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-login-finish-'));
  const config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 0,
    maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000, role: 'teacher' as const };
  const authenticated: Session = { state: 'authenticated', accountId: 'account', accountBound: true, lastAccessProof: new Date().toISOString(), browserAvailable: true };
  const unavailable = async (): Promise<never> => { throw new Error('unexpected_call'); };
  const adapter = {
    session: async () => authenticated,
    login: unavailable, completeLogin: async () => authenticated,
    loginState: () => ({ nativeAlive: true, finished: false }),
    signalLoginFinish: () => true,
    teacherCourses: async () => ({ items: [{ id: 'course', title: 'Synthetic course', sourceUrl: 'https://classroom.google.com/c/course', observedAt: new Date().toISOString() }], complete: false, incompletenessReason: 'fixture', observedAt: new Date().toISOString(), nextPage: null }),
    courses: unavailable, assignments: unavailable, assignment: unavailable, download: unavailable, upload: unavailable, turnIn: unavailable, reconcile: unavailable,
  } as unknown as ClassroomAdapter;
  const app = await createService(adapter, config, await privateToken(config.stateDir));
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    config.port = (app.server.address() as { port: number }).port;
    const { stdout } = await run(process.execPath, [cli, 'login', '--finish'], { cwd: '/', timeout: 15_000,
      env: { ...process.env, CLASSROOM_ROLE: 'teacher', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port), CLASSROOM_DOWNLOAD_DIR: config.downloadDir } });
    assert.match(stdout, /Requesting completion/);
    assert.match(stdout, /Classroom: verified/);
    assert.doesNotMatch(stdout, /Dedicated Chrome opened/);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('login --finish fails when no owned live window exists', { skip: macOnly }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-login-finish-none-'));
  const config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 0,
    maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000, role: 'teacher' as const };
  const unavailable = async (): Promise<never> => { throw new Error('unexpected_call'); };
  const adapter = {
    session: unavailable, login: unavailable, completeLogin: unavailable,
    loginState: () => ({ nativeAlive: false, finished: false }), signalLoginFinish: () => false,
    courses: unavailable, assignments: unavailable, assignment: unavailable, download: unavailable, upload: unavailable, turnIn: unavailable, reconcile: unavailable,
  } as unknown as ClassroomAdapter;
  const app = await createService(adapter, config, await privateToken(config.stateDir));
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    config.port = (app.server.address() as { port: number }).port;
    let failure: { code?: number; stderr?: string } | undefined;
    try {
      await run(process.execPath, [cli, 'login', '--finish'], { cwd: '/', timeout: 15_000,
        env: { ...process.env, CLASSROOM_ROLE: 'teacher', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port), CLASSROOM_DOWNLOAD_DIR: config.downloadDir } });
    } catch (error) { failure = error as typeof failure; }
    assert.equal(failure?.code, 1);
    assert.match(String(failure?.stderr), /native_login_not_active/);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('student login keeps the interactive terminal requirement', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-login-student-'));
  try {
    await assert.rejects(run(process.execPath, [cli, 'login'], { cwd: '/', timeout: 10_000,
      env: { ...process.env, CLASSROOM_ROLE: 'student', CLASSROOM_STATE_DIR: join(root, 'state'), CLASSROOM_PORT: '49993', CLASSROOM_DOWNLOAD_DIR: join(root, 'downloads') } }),
    error => /interactive_terminal_required/.test(String((error as { stderr?: string }).stderr)));
  } finally { await rm(root, { recursive: true, force: true }); }
});
