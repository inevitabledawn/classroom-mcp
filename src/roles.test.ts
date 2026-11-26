import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { configFromEnv, type Role } from './private.js';
import { createService } from './service.js';
import { Journal } from './journal.js';
import type { ClassroomAdapter } from './contracts.js';
import { renderPlist } from './service-install.js';

test('roles default to student, reject unknown values and survive service configuration', () => {
  assert.equal(configFromEnv({}).role, 'student');
  for (const value of ['', 'both', 'admin', 'Teacher']) assert.throws(() => configFromEnv({ CLASSROOM_ROLE: value }), /invalid CLASSROOM_ROLE/);
  const config = configFromEnv({ CLASSROOM_ROLE: 'teacher' });
  assert.equal(config.role, 'teacher');
  assert.match(renderPlist('/node', '/entry', '/logs', config), /<key>CLASSROOM_ROLE<\/key><string>teacher<\/string>/);
});

for (const role of ['student', 'teacher'] as Role[]) test(`${role} blocks opposite REST routes and historical operations before browser access`, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'classroom-roles-'));
  const journal = new Journal(join(dir, 'operations'));
  await journal.open();
  const { operation } = await journal.reserve('old', { route: role === 'student' ? 'teacher:grade' : 'upload', target: { courseId: 'c', assignmentId: 'a' }, body: {} });
  await journal.update(operation, 'succeeded', { result: { privateData: 'must-not-expose' } });
  const { operation: reconciliation } = await journal.reserve('recovery', { route: `reconcile:${operation.id}`, body: {} });
  await journal.update(reconciliation, 'succeeded');
  let calls = 0;
  const unavailable = async () => { calls++; throw new Error('must_not_call'); };
  const adapter = new Proxy({}, { get: (_, name) => ['close', 'cancelRead', 'browserStatus'].includes(String(name)) ? undefined : unavailable }) as ClassroomAdapter;
  const app = await createService(adapter, { ...configFromEnv({}), role, stateDir: dir }, 'secret');
  const headers = { host: 'localhost:47231', authorization: 'Bearer secret', 'content-type': 'application/json' };
  const student = ['/courses', '/courses/c/assignments', '/courses/c/assignments/a', '/upcoming', '/context', '/prepare-assignment', '/resolve-assignment', '/courses/c/assignments/a/submission/attachments', '/courses/c/assignments/a/submission/turn-in'];
  const teacher = ['/teacher/courses', '/teacher/prepare-review', '/teacher/courses/c/assignments', '/teacher/courses/c/assignments/a', '/teacher/courses/c/assignments/a/submissions/s/grade', '/teacher/courses/c/assignments/a/submissions/s/return'];
  try {
    for (const url of role === 'student' ? teacher : student) {
      const method = /grade|return|attachments$|turn-in$|context$|prepare-assignment$|prepare-review$/.test(url) ? 'POST' : 'GET';
      const response = await app.inject({ method, url, headers, ...(method === 'POST' ? { payload: '{}' } : {}) });
      assert.equal(response.statusCode, 403, `${url}: ${response.body}`);
      assert.equal(response.json().error.code, 'role_forbidden');
    }
    for (const id of [operation.id, reconciliation.id]) {
      for (const method of ['GET', 'POST'] as const) {
        const response = await app.inject({ method, url: `/operations/${id}${method === 'POST' ? '/reconcile' : ''}`, headers, ...(method === 'POST' ? { payload: '{}' } : {}) });
        assert.equal(response.statusCode, 403, response.body);
        assert.ok(!response.body.includes('must-not-expose'));
      }
    }
    assert.equal((await app.inject({ url: '/health', headers })).json().role, role);
    assert.equal(calls, 0);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('cloud entrypoints refuse startup by default before external actions', async () => {
  const env = { ...process.env, CLASSROOM_ENABLE_CLOUD: '' };
  for (const entry of ['dist/remote-mcp.js', 'ops/cloud/cloud-login.mjs']) {
    await assert.rejects(promisify(execFile)(process.execPath, [entry], { env }), /cloud_paused/);
  }
  await assert.rejects(promisify(execFile)('/bin/bash', ['ops/cloud/deploy-release.sh'], { env }), /Cloud deployment paused/);
});
