import test from 'node:test';
import assert from 'node:assert/strict';
import { preparationFixture } from './preparation-fixture.js';
import { createService } from './service.js';
import { LocalClient } from './api-client.js';
import { privateToken } from './private.js';
import { createServer } from 'node:http';

test('runtime identity is visible on reads and rejects adapter mismatch before browser execution', async () => {
  const f = await preparationFixture();
  const app = await createService(f.adapter, f.cfg, 'secret');
  const headers = { host: 'localhost:47231', authorization: 'Bearer secret' };
  try {
    const health = await app.inject({ url: '/health', headers });
    assert.match(String(health.headers['x-classroom-build']), /^[a-f0-9]{64}$/);
    assert.equal(health.headers['x-classroom-role'], 'student');
    assert.equal(health.json().version, '0.5.3');
    for (const extra of [{ 'x-classroom-role': 'teacher' }, { 'x-classroom-build': '0'.repeat(64) }]) {
      const reply = await app.inject({ url: '/courses', headers: { ...headers, ...extra } });
      assert.equal(reply.statusCode, 409);
      assert.match(reply.json().error.code, /adapter_daemon_(role|build)_mismatch/);
    }
    assert.equal(f.counts.session + f.counts.courses, 0);
  } finally { await app.close(); await f.close(); }
});

test('LocalClient reports daemon role mismatch from the ordinary response', async () => {
  const f = await preparationFixture();
  const app = await createService(f.adapter, f.cfg, await privateToken(f.cfg.stateDir));
  await app.listen({ host: '127.0.0.1', port: 0 });
  f.cfg.port = (app.server.address() as { port: number }).port;
  try {
    await assert.rejects(new LocalClient({ ...f.cfg, role: 'teacher' }).request('GET', '/courses'), { code: 'adapter_daemon_role_mismatch' });
    assert.equal(f.counts.courses, 0);
  } finally { await app.close(); await f.close(); }
});

test('an old daemon cannot receive the first mutation before identity compatibility is verified', async () => {
  const f = await preparationFixture(); await privateToken(f.cfg.stateDir);
  let writes = 0;
  const server = createServer((request, response) => { if (request.method === 'POST') writes++; response.setHeader('content-type', 'application/json'); response.end('{"status":"ok"}'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); f.cfg.port = (server.address() as { port: number }).port;
  try {
    for (const suffix of ['', '?refresh=true', '#fragment']) await assert.rejects(new LocalClient(f.cfg).request('POST', `/courses/course/assignments/exact/submission/attachments${suffix}`, { relativePath: 'answer.pdf' }, 'never-write'), { code: 'daemon_upgrade_required' });
    assert.equal(writes, 0);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await f.close(); }
});

test('a legacy adapter cannot mutate a new daemon without explicit role/build identity', async () => {
  const f = await preparationFixture();
  const app = await createService(f.adapter, f.cfg, 'secret');
  try {
    const response = await app.inject({ method: 'POST', url: '/courses/course/assignments/exact/submission/turn-in', headers: { host: 'localhost:47231', authorization: 'Bearer secret', 'content-type': 'application/json', 'idempotency-key': 'old-adapter' },
      payload: { expectedState: 'not_submitted', expectedAttachmentIds: [], allowEmpty: true } });
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(response.json().error.code, 'adapter_upgrade_required');
    assert.equal(f.counts.session + f.counts.assignments + f.counts.writes, 0);
  } finally { await app.close(); await f.close(); }
});
