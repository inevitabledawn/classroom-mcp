import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createService } from './service.js';
import { privateToken, type Config } from './private.js';
import type { ClassroomAdapter, Session } from './contracts.js';
import { LocalClient } from './api-client.js';
import { launchAction, renderPlist, serviceLabel, stageService } from './service-install.js';

const unknown: Session = { state: 'unknown', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true, reason: 'classroom_inspection_required' };
const unsupported = async (): Promise<never> => { throw new Error('must_not_call'); };
const fake: ClassroomAdapter = { session: async () => unknown, login: async () => unknown, completeLogin: async () => unknown,
  courses: unsupported, assignments: unsupported, assignment: unsupported, download: unsupported,
  upload: unsupported, turnIn: unsupported, reconcile: async () => ({ verdict: 'unknown' }) };
const setup = async (adapter = fake, role: 'student' | 'teacher' = 'student') => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-mcp-'));
  const config: Config = { role, stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 48000 + Math.floor(Math.random() * 1000), maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const token = await privateToken(config.stateDir);
  const app = await createService(adapter, config, token);
  await app.listen({ host: '127.0.0.1', port: config.port });
  return { root, config, app };
};
const resultJson = (value: { content?: unknown[] }) => JSON.parse((value.content?.[0] as { text: string }).text);

test('official SDK stdio lists and calls REST tools, with idempotency and daemon errors', async () => {
  const { config, app } = await setup();
  const client = new Client({ name: 'classroom-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.js')], env: { ...process.env, CLASSROOM_ROLE: config.role ?? 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) } as Record<string, string>, stderr: 'pipe' });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map(tool => tool.name).sort(), ['assignment', 'assignments', 'courses', 'download', 'health', 'materials', 'operation', 'prepare_assignment', 'prepare_context', 'reconcile', 'resolve_assignment', 'session', 'turn_in', 'upcoming', 'upload']);
    const health = await client.callTool({ name: 'health', arguments: {} });
    assert.equal(resultJson(health).status, 'ok');
    assert.equal(health.structuredContent, undefined);
    assert.equal(resultJson(await client.callTool({ name: 'session', arguments: {} })).reason, 'classroom_inspection_required');
    const noRead = await client.callTool({ name: 'courses', arguments: {} });
    assert.equal(noRead.isError, true); assert.equal((noRead.content?.[0] as { text: string }).text, 'session_unverified');
    const local = new LocalClient(config);
    const first = await local.request('POST', '/session/login', {}, 'same-login-key') as { operationId: string };
    const duplicate = await local.request('POST', '/session/login', {}, 'same-login-key') as { operationId: string };
    assert.equal(first.operationId, duplicate.operationId);
    const bad = await fetch(`http://127.0.0.1:${config.port}/health`, { headers: { Authorization: 'Bearer wrong' } });
    assert.equal(bad.status, 401);
    const malformed = await fetch(`http://127.0.0.1:${config.port}/session/login`, { method: 'POST', headers: { Authorization: `Bearer ${await readFile(join(config.stateDir, 'token'), 'utf8')}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'malformed' }, body: '{' });
    assert.deepEqual(await malformed.json(), { error: { code: 'invalid_request', message: 'invalid_request' } });
    await app.close();
    const down = await client.callTool({ name: 'health', arguments: {} });
    assert.equal(down.isError, true); assert.equal((down.content?.[0] as { text: string }).text, 'daemon_unavailable');
  } finally { await client.close(); await app.close(); }
});

test('official SDK material search resolves subject to the paged REST index without browser writes', async () => {
  const observedAt = new Date().toISOString();
  const { config, app } = await setup({ ...fake,
    session: async () => ({ state: 'authenticated', accountId: 'test', accountBound: true, lastAccessProof: observedAt, browserAvailable: true }),
    courses: async () => ({ items: [{ id: 'algebra', title: 'Алгебра', sourceUrl: null, observedAt }], complete: false, incompletenessReason: 'unverified', nextPage: null, observedAt }),
    assignmentIndex: async (courseId, offset, limit) => {
      assert.equal(courseId, 'algebra'); assert.equal(offset, 12); assert.equal(limit, 6);
      return { items: [], complete: false, incompletenessReason: 'unverified', nextPage: '18', observedAt };
    } });
  const client = new Client({ name: 'materials-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.js')], env: { ...process.env, CLASSROOM_ROLE: config.role ?? 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) } as Record<string, string>, stderr: 'pipe' }));
    const result = await client.callTool({ name: 'materials', arguments: { subject: 'алгебра', topic: 'логарифм', offset: 12 } });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent, undefined);
    assert.equal(resultJson(result).nextOffset, 18);
    assert.equal(resultJson(result).complete, false);
  } finally { await client.close(); await app.close(); }
});

test('MCP weekly overview and assignment listing never hydrate details or start the heavy legacy course read', async () => {
  const observedAt = new Date().toISOString();
  const { config, app } = await setup({ ...fake,
    session: async () => ({ state: 'authenticated', accountId: 'test', accountBound: true, lastAccessProof: observedAt, browserAvailable: true }),
    upcoming: async week => ({ week, weekStart: '2026-10-19', weekEnd: '2026-10-25', timezone: 'Europe/Kyiv', observedAt, sourceUrl: 'https://classroom.google.com/a/not-turned-in/all', items: [], unresolved: [], withoutDeadlineCount: 21, groups: [], complete: false, limitations: ['assigned_view_only'] }),
    assignmentIndex: async () => ({ items: [{ id: 'lesson', courseId: 'algebra', title: 'Логарифми', preview: '', sourceUrl: 'https://classroom.google.com/c/algebra/a/lesson/details', detailType: 'assignment' }], complete: false, incompletenessReason: 'unverified', nextPage: '12', observedAt }) });
  const client = new Client({ name: 'fast-list-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.js')], env: { ...process.env, CLASSROOM_ROLE: config.role ?? 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) } as Record<string, string>, stderr: 'pipe' }));
    const weekly = await client.callTool({ name: 'upcoming', arguments: {} });
    assert.notEqual(weekly.isError, true); assert.equal(resultJson(weekly).week, 'next');
    assert.equal(resultJson(weekly).cached, false);
    assert.equal(resultJson(await client.callTool({ name: 'upcoming', arguments: {} })).cached, true);
    const result = await client.callTool({ name: 'assignments', arguments: { courseId: 'algebra' } });
    assert.notEqual(result.isError, true);
    const value = resultJson(result);
    assert.equal(value.items[0].id, 'lesson');
    assert.equal(value.items[0].state, 'unknown');
    assert.equal(value.items[0].deadline.status, 'unavailable');
    assert.equal(value.nextPage, '12');
  } finally { await client.close(); await app.close(); }
});

test('MCP teacher view returns instructions without submission data and full state stays fresh', async () => {
  const { app, config } = await setup({ ...fake,
    session: async () => ({ state: 'authenticated', accountId: 'account', accountBound: true, lastAccessProof: new Date().toISOString(), browserAvailable: true }),
    assignment: async (target, teacher) => ({ id: target.assignmentId, courseId: target.courseId, title: 'Instructions', text: teacher ? 'Teacher text' : 'Full text', sourceUrl: null, type: 'unknown', observedAt: new Date().toISOString(),
      deadline: { status: 'unavailable', rawDate: null, rawTime: null, timezone: null, instant: null }, maxPoints: 11, teacherAttachments: [], submission: { state: 'unknown', rawState: 'С оценкой', grade: 8, attachments: [] },
      capabilities: { download: { supported: false, reason: null, verification: 'unimplemented' }, upload: { supported: false, reason: null, verification: 'unimplemented' }, turnIn: { supported: false, reason: null, verification: 'unimplemented' } } }) });
  const client = new Client({ name: 'teacher-view-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.js')], env: { ...process.env, CLASSROOM_ROLE: config.role ?? 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) } as Record<string, string>, stderr: 'pipe' }));
    const target = { courseId: 'course', assignmentId: 'lesson' };
    const light = await client.callTool({ name: 'assignment', arguments: { ...target, view: 'materials', refresh: true } });
    assert.notEqual(light.isError, true); assert.equal(resultJson(light).text, 'Teacher text'); assert.equal(resultJson(light).capabilities, undefined);
    const full = await client.callTool({ name: 'assignment', arguments: target });
    assert.equal(resultJson(full).text, 'Full text'); assert.equal(resultJson(full).submission.state, 'unknown');
    assert.equal(resultJson(full).submission.grade, 8); assert.equal(resultJson(full).maxPoints, 11);
  } finally { await client.close(); await app.close(); }
});

test('service staging uses absolute copied runtime, escapes plist, preserves private state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-install-'));
  const config: Config = { stateDir: join(root, 'app & state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const source = join(root, 'source');
  await mkdir(join(source, 'dist'), { recursive: true });
  await mkdir(join(source, 'native'), { recursive: true });
  await writeFile(join(source, 'native', 'extract-office.py'), 'fixture');
  await mkdir(join(source, 'node_modules', 'node', 'bin'), { recursive: true });
  await writeFile(join(source, 'dist', 'daemon.js'), '');
  await writeFile(join(source, 'node_modules', 'node', 'bin', 'node'), '');
  await writeFile(join(source, 'package.json'), '{}');
  const rendered = renderPlist('/a&b', '/c<d', '/logs', config);
  assert.match(rendered, /a&amp;b/); assert.match(rendered, /c&lt;d/);
  const paths = await stageService(config, source, join(root, 'home'));
  const plist = await readFile(paths.plist, 'utf8');
  assert.match(plist, /service-app-[^/]+\/dist\/daemon.js/);
  assert.match(plist, /app &amp; state/);
  assert.equal((await readFile(join(paths.app, 'dist', 'daemon.js'), 'utf8')), '');
  assert.equal(await readFile(join(paths.app, 'native', 'extract-office.py'), 'utf8'), 'fixture');
});
test('service staging falls back to the running Node for an npm install without an embedded runtime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-install-npm-'));
  const config: Config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const source = join(root, 'source');
  await mkdir(join(source, 'dist'), { recursive: true });
  await mkdir(join(source, 'native'), { recursive: true });
  await mkdir(join(source, 'node_modules'), { recursive: true });
  await writeFile(join(source, 'dist', 'daemon.js'), '');
  await writeFile(join(source, 'package.json'), '{}');
  const paths = await stageService(config, source, join(root, 'home'));
  const plist = await readFile(paths.plist, 'utf8');
  assert.ok(plist.includes(process.execPath));
});
test('service staging copies hoisted dependencies for a local npm install', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-install-hoisted-'));
  const config: Config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const source = join(root, 'project', 'node_modules', 'classroom-mcp');
  await mkdir(join(source, 'dist'), { recursive: true });
  await mkdir(join(source, 'native'), { recursive: true });
  await mkdir(join(root, 'project', 'node_modules', 'fastify'), { recursive: true });
  await writeFile(join(source, 'dist', 'daemon.js'), '');
  await writeFile(join(source, 'package.json'), '{"dependencies":{"fastify":"5"}}');
  await writeFile(join(root, 'project', 'node_modules', 'fastify', 'package.json'), '{"name":"fastify"}');
  const paths = await stageService(config, source, join(root, 'home'));
  const plist = await readFile(paths.plist, 'utf8');
  assert.ok(plist.includes(process.execPath));
  assert.equal(await readFile(join(paths.app, 'node_modules', 'fastify', 'package.json'), 'utf8'), '{"name":"fastify"}');
  await assert.rejects(readFile(join(paths.app, 'node_modules', 'classroom-mcp', 'package.json')));
});
test('service staging merges a partial nested tree with hoisted dependencies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-install-mixed-'));
  const config: Config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const modules = join(root, 'project', 'node_modules');
  const source = join(modules, 'classroom-mcp');
  await mkdir(join(source, 'dist'), { recursive: true });
  await mkdir(join(source, 'native'), { recursive: true });
  await mkdir(join(source, 'node_modules', 'fastify'), { recursive: true });
  await mkdir(join(modules, 'fastify'), { recursive: true });
  await mkdir(join(modules, 'pino'), { recursive: true });
  await mkdir(join(modules, 'zod'), { recursive: true });
  await writeFile(join(source, 'dist', 'daemon.js'), '');
  await writeFile(join(source, 'package.json'), '{"dependencies":{"fastify":"^5","zod":"^4"}}');
  await writeFile(join(source, 'node_modules', 'fastify', 'package.json'), '{"name":"fastify","version":"5.12.7","dependencies":{"pino":"^9"}}');
  await writeFile(join(modules, 'fastify', 'package.json'), '{"name":"fastify","version":"4.28.1"}');
  await writeFile(join(modules, 'pino', 'package.json'), '{"name":"pino","version":"9.0.0"}');
  await writeFile(join(modules, 'zod', 'package.json'), '{"name":"zod","version":"4.6.7"}');
  const paths = await stageService(config, source, join(root, 'home'));
  const plist = await readFile(paths.plist, 'utf8');
  assert.ok(plist.includes(process.execPath));
  assert.equal(JSON.parse(await readFile(join(paths.app, 'node_modules', 'fastify', 'package.json'), 'utf8')).version, '5.12.7');
  assert.equal(JSON.parse(await readFile(join(paths.app, 'node_modules', 'pino', 'package.json'), 'utf8')).version, '9.0.0');
  assert.equal(JSON.parse(await readFile(join(paths.app, 'node_modules', 'zod', 'package.json'), 'utf8')).version, '4.6.7');
});
test('service staging nests a conflicting transitive dependency under its requester', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-install-version-conflict-'));
  const config: Config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const modules = join(root, 'project', 'node_modules');
  const source = join(modules, 'classroom-mcp');
  await mkdir(join(source, 'dist'), { recursive: true });
  await mkdir(join(source, 'native'), { recursive: true });
  await mkdir(join(source, 'node_modules', 'foo'), { recursive: true });
  await mkdir(join(modules, 'b'), { recursive: true });
  await mkdir(join(modules, 'foo'), { recursive: true });
  await writeFile(join(source, 'dist', 'daemon.js'), '');
  await writeFile(join(source, 'package.json'), '{"dependencies":{"b":"1"}}');
  await writeFile(join(source, 'node_modules', 'foo', 'package.json'), '{"name":"foo","version":"1.0.0"}');
  await writeFile(join(modules, 'b', 'package.json'), '{"name":"b","version":"1.0.0","dependencies":{"foo":"2"}}');
  await writeFile(join(modules, 'foo', 'package.json'), '{"name":"foo","version":"2.0.0"}');
  const paths = await stageService(config, source, join(root, 'home'));
  assert.equal(JSON.parse(await readFile(join(paths.app, 'node_modules', 'foo', 'package.json'), 'utf8')).version, '1.0.0');
  const nested = join(paths.app, 'node_modules', 'b', 'node_modules', 'foo', 'package.json');
  assert.equal(JSON.parse(await readFile(nested, 'utf8')).version, '2.0.0');
  assert.equal(await realpath(createRequire(join(paths.app, 'node_modules', 'b', 'package.json')).resolve('foo/package.json')), await realpath(nested));
});
test('uninstall preserves plist when launchctl bootout fails without confirmed unloaded state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-uninstall-'));
  const config: Config = { stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const plist = join(root, 'Library', 'LaunchAgents', `${serviceLabel}.plist`);
  await mkdir(join(root, 'Library', 'LaunchAgents'), { recursive: true });
  await writeFile(plist, `label ${serviceLabel}`, { mode: 0o600 });
  const failed = async () => { throw Object.assign(new Error('launchctl unavailable'), { stderr: 'Input/output error' }); };
  await assert.rejects(launchAction('uninstall', config, root, failed));
  assert.match(await readFile(plist, 'utf8'), /local.classroom.daemon/);
});

test('teacher MCP workflow reads grades, creates once and returns only the expected work', async () => {
  const observedAt = new Date().toISOString();
  const course = { id: 'course', title: 'Test course', sourceUrl: 'https://classroom.google.com/c/course', observedAt };
  const assignment = { courseId: 'course', id: 'work', title: 'Test task', text: 'Read this', maxPoints: 10, attachments: [], sourceUrl: 'https://classroom.google.com/c/course/a/work/details', observedAt };
  const work = { courseId: 'course', assignmentId: 'work', studentId: 'student', studentName: 'Test student', state: 'submitted' as 'submitted' | 'returned', rawState: 'done', grade: 8, maxPoints: 10, attachments: [], detailLoaded: true, text: '', sourceUrl: 'https://classroom.google.com/c/course/a/work/submissions/by-status/and-sort-name/student/student', observedAt };
  const list = <T>(items: T[]) => ({ items, observedAt, complete: false, incompletenessReason: 'fixture', nextPage: null });
  let creates = 0; let returns = 0;
  const { app, config } = await setup({ ...fake,
    session: async () => ({ state: 'authenticated', accountId: 'teacher', accountBound: true, lastAccessProof: observedAt, browserAvailable: true }),
    teacherCourses: async () => list([course]), teacherAssignments: async () => list([assignment]), teacherAssignment: async () => assignment,
    teacherSubmissions: async () => list([{ ...work, detailLoaded: false }]), teacherSubmission: async () => ({ ...work }),
    teacherCreateAssignment: async (_course, body, before) => { assert.equal(body.title, assignment.title); await before(); creates++; return assignment; },
    teacherReturn: async (_target, student, _body, before) => { assert.equal(student, 'student'); await before(); returns++; work.state = 'returned'; },
  }, 'teacher');
  const client = new Client({ name: 'teacher-workflow-test', version: '1' });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    assert.notEqual(r.isError, true, JSON.stringify(r)); return resultJson(r);
  };
  const finish = async (op: { operationId: string }) => call('operation', { operationId: op.operationId, waitSeconds: 1 });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.js')], env: { ...process.env, CLASSROOM_ROLE: config.role ?? 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) } as Record<string, string>, stderr: 'pipe' }));
    const names = (await client.listTools()).tools.map(tool => tool.name);
    assert.equal(names.length, 14);
    assert.ok(!names.includes('upload') && !names.includes('courses') && !names.includes('turn_in'));
    assert.equal((await call('teacher_courses')).items[0].id, 'course');
    assert.equal((await call('teacher_assignments', { courseId: 'course' })).items[0].id, 'work');
    const target = { courseId: 'course', assignmentId: 'work' };
    assert.equal((await call('teacher_assignment', target)).text, 'Read this');
    const summary = (await call('teacher_submissions', target)).items[0];
    assert.equal(summary.grade, 8); assert.equal(summary.detailLoaded, false);
    const detail = await call('teacher_submission', { ...target, studentId: 'student' });
    assert.equal(detail.grade, 8); assert.equal(detail.maxPoints, 10); assert.equal(detail.detailLoaded, true);
    const creation = { courseId: 'course', title: assignment.title, text: assignment.text, maxPoints: 10, idempotencyKey: 'create-once' };
    const created = await call('teacher_create_assignment', creation);
    assert.equal((await finish(created)).stage, 'succeeded');
    assert.equal((await call('teacher_create_assignment', creation)).operationId, created.operationId);
    assert.equal(creates, 1);
    const expected = { ...target, studentId: 'student', expectedState: 'submitted', expectedGrade: 8, expectedAttachmentIds: [], idempotencyKey: 'return-once' };
    const stale = await call('teacher_return_work', { ...expected, expectedGrade: 7, idempotencyKey: 'stale' });
    assert.equal((await finish(stale)).stage, 'failed'); assert.equal(returns, 0);
    const returned = await call('teacher_return_work', expected);
    assert.equal((await finish(returned)).stage, 'succeeded');
    assert.equal((await call('teacher_return_work', expected)).operationId, returned.operationId);
    assert.equal(returns, 1);
    assert.equal((await call('teacher_submission', { ...target, studentId: 'student' })).state, 'returned');
  } finally { await client.close(); await app.close(); }
});

test('MCP operation waits by default and exposes efficient workflow guidance', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { app, config } = await setup({ ...fake, login: async () => {
    started.resolve(); await release.promise; return unknown;
  } });
  const client = new Client({ name: 'operation-wait-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.js')], env: { ...process.env, CLASSROOM_ROLE: config.role ?? 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) } as Record<string, string>, stderr: 'pipe' }));
    const op = await new LocalClient(config).request('POST', '/session/login', {}, 'wait-test') as { operationId: string };
    await started.promise;
    const immediate = await client.callTool({ name: 'operation', arguments: { operationId: op.operationId, waitSeconds: 0 } });
    assert.equal(resultJson(immediate).stage, 'running');
    const completed = client.callTool({ name: 'operation', arguments: { operationId: op.operationId } });
    const timer = setTimeout(() => release.resolve(), 100);
    try { assert.equal(resultJson(await completed).stage, 'succeeded'); }
    finally { clearTimeout(timer); release.resolve(); }
    assert.match(client.getInstructions() ?? '', /Do not routinely call health or session/);
  } finally { release.resolve(); await client.close(); await app.close(); }
});
