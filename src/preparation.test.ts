import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, lstat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { preparationFixture, fixtureAttachment, fixturePdf } from './preparation-fixture.js';
import { prepareAssignment, preparationInput } from './preparation.js';
import { createService } from './service.js';
import { Journal } from './journal.js';

const input = (values = {}) => preparationInput.parse({ courseId: 'course', assignmentId: 'exact', attachmentIds: ['pdf'], ...values });
const build = (f: Awaited<ReturnType<typeof preparationFixture>>, values = {}, account = 'synthetic-account') => prepareAssignment(f.adapter, f.cfg, account, input(values), randomUUID());
const headers = { host: 'localhost:47231', authorization: 'Bearer secret', 'content-type': 'application/json' };
async function serviceFixture() {
  const f = await preparationFixture();
  const app = await createService(f.adapter, f.cfg, 'secret');
  const post = (key: string, extra = {}) => app.inject({ method: 'POST', url: '/prepare-assignment', headers: { ...headers, 'idempotency-key': key }, payload: { ...input(), ...extra } });
  return { ...f, app, post, close: async () => { await app.close(); await f.close(); } };
}

test('exact preparation preserves verbatim source, observed metadata and explicit inventory without index/submission fanout', async () => {
  const f = await preparationFixture();
  const original = f.adapter.assignment;
  f.adapter.assignment = async (target, materialsOnly, selected) => { assert.equal(materialsOnly, true); assert.deepEqual(selected, []); assert.deepEqual(target, { courseId: 'course', assignmentId: 'exact' }); return original(target, materialsOnly); };
  try {
    const result = await build(f, { attachmentIds: [] });
    assert.equal(result.assignment.text, f.assignment.text);
    assert.equal(result.assignment.title, f.assignment.title);
    assert.equal(result.assignment.criteria, null);
    assert.equal(result.assignment.deadline.status, 'unavailable');
    assert.equal(result.complete, true);
    assert.deepEqual(result.files, []);
    assert.deepEqual(result.coverage.unselectedAttachmentIds, ['pdf']);
    assert.equal(result.attachments[0].selected, false);
    assert.equal(f.counts.assignments, 1);
    assert.equal(f.counts.courses + f.counts.indexes + f.counts.downloads + f.counts.writes, 0);
    assert.equal((await lstat(result.manifestPath)).mode & 0o077, 0);
    assert.equal('submission' in result.assignment, false);
  } finally { await f.close(); }
});

test('fresh bytes detect edits under stable file IDs; snapshot is explicit; extraction is reused only after validation', async () => {
  const f = await preparationFixture();
  const original = f.adapter.assignment;
  f.adapter.assignment = async (target, materialsOnly, selected) => { assert.deepEqual(selected, ['pdf']); return original(target, materialsOnly, selected); };
  try {
    const first = await build(f);
    assert.equal(first.complete, true);
    assert.equal(first.summary.downloaded, 1);
    assert.equal(first.summary.extractionRuns, 1);
    const original = first.files![0];
    assert.equal(original.status, 'text_extracted');
    assert.equal(original.complete, true);
    assert.ok((original.warnings as string[]).includes('image_only_page_2'));
    assert.match(String(original.extractionVersion), /^[a-f0-9]{64}$/);
    const second = await build(f);
    assert.equal(second.summary.extractionHits, 1);
    assert.equal(second.summary.extractionRuns, 0);
    assert.equal(second.summary.downloaded, 1);
    f.assignment.text = 'Changed instructions.\nDo not use the previous exercise.';
    f.setBytes(fixturePdf(['Changed source under same Drive ID', '']));
    const snapshot = await build(f, { freshness: 'snapshot' });
    assert.equal(snapshot.assignment.text, f.assignment.text);
    assert.equal(snapshot.freshness.policy, 'snapshot');
    assert.equal(snapshot.summary.cacheHits, 1);
    assert.equal(snapshot.files![0].sha256, original.sha256);
    const fresh = await build(f);
    assert.notEqual(fresh.files![0].sha256, original.sha256);
    assert.match(await readFile(fresh.contextPath, 'utf8'), /Changed source under same Drive ID/);
    assert.match(await readFile(first.contextPath, 'utf8'), /Exact source formula/);
    const isolated = await build(f, { freshness: 'snapshot' }, 'other-account');
    assert.notEqual(isolated.bundlePath.split('/bundles/')[0], first.bundlePath.split('/bundles/')[0]);
    assert.equal(isolated.summary.cacheHits, 0);
    const otherRole = await prepareAssignment(f.adapter, { ...f.cfg, role: 'teacher' }, 'synthetic-account', input({ freshness: 'snapshot' }), randomUUID());
    assert.equal(otherRole.summary.cacheHits, 0);
  } finally { await f.close(); }
});

test('exact IDs do not impose search limits on titles and unavailable instructions stay incomplete on disk', async () => {
  const f = await preparationFixture();
  try {
    for (const title of ['', 'Long title '.repeat(30)]) {
      f.assignment.title = title;
      const result = await build(f, { attachmentIds: [] });
      assert.equal(result.assignment.title, title);
      assert.equal(result.complete, true);
    }
    f.assignment.text = null;
    const result = await build(f, { attachmentIds: [] });
    assert.equal(result.complete, false);
    assert.equal(result.coverage.instructionsAvailable, false);
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'));
    assert.equal(manifest.complete, false);
    assert.ok(manifest.limits.includes('instructions_unavailable'));
  } finally { await f.close(); }
});

test('malformed targets and URLs fail closed before any download; material IDs never masquerade as assignments', async () => {
  const f = await preparationFixture();
  try {
    for (const courseId of ['../course', 'c/a', 'c?x=1', 'https://example.test', 'a%2fb', '']) assert.throws(() => input({ courseId }));
    assert.throws(() => input({ attachmentIds: ['pdf', 'pdf'] }));
    assert.throws(() => input({ attachmentIds: Array.from({ length: 11 }, (_, n) => String(n)) }));
    for (const sourceUrl of ['https://classroom.google.com/c/course/m/exact/details', 'https://classroom.google.com/c/other/a/exact/details', 'https://evil.test/c/course/a/exact/details']) {
      f.assignment.sourceUrl = sourceUrl;
      await assert.rejects(build(f), { code: 'state_conflict' });
    }
    f.assignment.sourceUrl = 'https://classroom.google.com/c/course/a/exact/details';
    for (const sourceUrl of ['file:///etc/passwd', 'https://drive.google.com.evil.test/file/d/pdf/view', 'https://user:pass@drive.google.com/file/d/pdf/view', 'https://drive.google.com/file/d/../view', 'https://127.0.0.1/file/d/pdf/view']) {
      f.assignment.teacherAttachments = [{ ...fixtureAttachment(), sourceUrl }];
      await assert.rejects(build(f), { code: 'invalid_source_url' });
    }
    f.assignment.teacherAttachments = [fixtureAttachment()];
    await assert.rejects(build(f, { attachmentIds: ['missing'] }), { code: 'attachment_unavailable' });
    f.adapter.assignment = async () => ({ ...f.assignment, id: 'different' });
    await assert.rejects(build(f), { code: 'state_conflict' });
    assert.equal(f.counts.downloads, 0);
  } finally { await f.close(); }
});

test('partial extraction retains original, cannot become a complete snapshot hit, and login pages are not source files', async () => {
  const f = await preparationFixture();
  try {
    f.setBytes(Buffer.from('%PDF-invalid'));
    const failed = await build(f);
    assert.equal(failed.complete, false);
    assert.equal(failed.files![0].status, 'unreadable');
    assert.equal(await readFile(String(failed.files![0].originalPath), 'utf8'), '%PDF-invalid');
    const retry = await build(f, { freshness: 'snapshot' });
    assert.equal(retry.summary.cacheHits, 0);
    assert.equal(retry.summary.downloaded, 1);
    f.setBytes(Buffer.from('<html>Sign in</html>'));
    const login = await build(f);
    assert.equal(login.complete, false);
    assert.equal(login.files![0].status, 'failed');
    assert.equal(login.files![0].reason, 'download_login_or_error');
    f.adapter.download = async () => { throw Object.assign(new Error('sensitive must not escape'), { code: 'drive_login_required' }); };
    await assert.rejects(build(f), { code: 'drive_login_required' });
  } finally { await f.close(); }
});

test('large source units are explicitly omitted inline and remain fully retrievable from extraction and originals', async () => {
  const f = await preparationFixture();
  try {
    f.setBytes(fixturePdf(['X'.repeat(15_000)]));
    const result = await build(f);
    const content = result.files![0].content as { units: unknown[]; omittedUnits: string[]; complete: boolean; extractionPath: string };
    assert.deepEqual(content.omittedUnits, ['Page 1']);
    assert.equal(content.complete, false);
    assert.equal(content.units.length, 0);
    const full = JSON.parse(await readFile(content.extractionPath, 'utf8'));
    assert.ok(full.units[0].text.length >= 15_000);
    assert.equal(result.complete, true); // Storage coverage differs from bounded inline coverage.
  } finally { await f.close(); }
});

test('cache symlinks are rejected and never followed as originals', async () => {
  const f = await preparationFixture();
  try {
    const first = await build(f);
    const path = String(first.files![0].originalPath);
    const { unlink } = await import('node:fs/promises');
    await unlink(path);
    const outside = join(f.root, 'outside.pdf'); await writeFile(outside, fixturePdf(['Private outside source']));
    await symlink(outside, path);
    const second = await build(f, { freshness: 'snapshot' });
    assert.equal(second.summary.cacheHits, 0);
    assert.equal(second.summary.downloaded, 1);
    assert.doesNotMatch(await readFile(second.contextPath, 'utf8'), /Private outside source/);
  } finally { await f.close(); }
});

test('inline service completion and retry share one durable operation; waitSeconds does not alter idempotent work', async () => {
  const f = await serviceFixture();
  try {
    const response = await f.post('stable');
    assert.equal(response.statusCode, 200, response.body);
    const first = response.json();
    assert.equal(first.stage, 'succeeded');
    assert.equal(first.operationId, first.id);
    assert.equal(first.result.assignment.text, f.assignment.text);
    const retry = await f.post('stable', { waitSeconds: 0 });
    assert.equal(retry.json().operationId, first.operationId);
    assert.equal(f.counts.downloads, 1);
    assert.equal((await f.post('stable', { attachmentIds: [] })).statusCode, 409);
    f.setSession({ state: 'authenticated', accountId: 'another-account', accountBound: true, lastAccessProof: new Date().toISOString(), browserAvailable: true });
    assert.equal((await f.post('stable')).json().error.code, 'account_mismatch');
    const poll = await f.app.inject({ url: `/operations/${first.operationId}`, headers });
    assert.equal(poll.json().error.code, 'account_mismatch');
    assert.ok(!poll.body.includes(f.assignment.text!));
  } finally { await f.close(); }
});

test('slow work returns one operation; nonblocking polls and client retry do not enqueue nested browser work', async () => {
  const f = await serviceFixture(); f.setDelay(200);
  try {
    const first = await f.post('slow', { waitSeconds: 0 });
    assert.equal(first.statusCode, 202);
    const id = first.json().operationId;
    const start = performance.now();
    const pending = await f.app.inject({ url: `/operations/${id}?waitSeconds=0`, headers });
    assert.ok(performance.now() - start < 150, pending.body);
    assert.ok(['queued', 'running'].includes(pending.json().stage));
    const retry = f.post('slow', { waitSeconds: 1 });
    const poll = await f.app.inject({ url: `/operations/${id}?waitSeconds=1`, headers });
    assert.equal(poll.json().stage, 'succeeded', poll.body);
    assert.equal((await retry).json().operationId, id);
    assert.equal(f.counts.downloads, 1);
    assert.equal(f.counts.assignments, 1);
  } finally { await f.close(); }
});

test('authentication failures cannot return cached source content or start downloads', async () => {
  for (const state of ['login_required', 'challenge_required', 'unknown', 'account_mismatch'] as const) {
    const f = await serviceFixture();
    try {
      f.setSession({ state: state === 'account_mismatch' ? 'authenticated' : state, accountId: 'synthetic-account', accountBound: true,
        lastAccessProof: new Date().toISOString(), browserAvailable: true, ...(state === 'account_mismatch' ? { reason: state } : {}) });
      const response = await f.post(`auth-${state}`);
      assert.equal(response.json().stage, 'failed', response.body);
      assert.equal(response.json().error.code, state === 'unknown' ? 'session_unverified' : state);
      assert.equal(f.counts.assignments + f.counts.downloads, 0);
    } finally { await f.close(); }
  }
});

test('restart retains interrupted identity and rejects resume from a different account without downloads', async () => {
  const f = await preparationFixture();
  const journal = new Journal(join(f.cfg.stateDir, 'operations')); await journal.open();
  const { operation } = await journal.reserve('interrupted', { route: 'prepare-assignment', target: { courseId: 'course', assignmentId: 'exact' }, body: input() });
  await journal.update(operation, 'running', { accountScope: 'unverified-scope', result: { phase: 'processing_files', processed: 1 } });
  const app = await createService(f.adapter, f.cfg, 'secret');
  try {
    const response = await app.inject({ method: 'POST', url: '/prepare-assignment', headers: { ...headers, 'idempotency-key': 'interrupted' }, payload: input() });
    assert.equal(response.json().error.code, 'account_mismatch');
    const reopened = new Journal(join(f.cfg.stateDir, 'operations')); await reopened.open();
    assert.equal(reopened.get(operation.id)?.stage, 'failed');
    assert.equal(reopened.get(operation.id)?.error?.code, 'account_mismatch');
    assert.equal(f.counts.downloads, 0);
  } finally { await app.close(); await f.close(); }
});

test('interrupted preparation resumes under the same operation and account, without external writes', async () => {
  const f = await preparationFixture();
  const journal = new Journal(join(f.cfg.stateDir, 'operations')); await journal.open();
  const { operation } = await journal.reserve('resume', { route: 'prepare-assignment', target: { courseId: 'course', assignmentId: 'exact' }, body: input() });
  await journal.update(operation, 'running', { accountScope: createHash('sha256').update('student:synthetic-account').digest('hex'), result: { phase: 'processing_files', processed: 0 } });
  const app = await createService(f.adapter, f.cfg, 'secret');
  try {
    const response = await app.inject({ method: 'POST', url: '/prepare-assignment', headers: { ...headers, 'idempotency-key': 'resume' }, payload: input() });
    assert.equal(response.json().operationId, operation.id);
    assert.equal(response.json().stage, 'succeeded', response.body);
    assert.equal(f.counts.downloads, 1); assert.equal(f.counts.writes, 0);
  } finally { await app.close(); await f.close(); }
});

test('client disconnect leaves preparation durable and the same-key retry does not repeat work', async () => {
  const f = await preparationFixture(); f.setDelay(250);
  const app = await createService(f.adapter, f.cfg, 'secret');
  await app.listen({ host: '127.0.0.1', port: 0 }); f.cfg.port = (app.server.address() as { port: number }).port;
  const controller = new AbortController();
  try {
    const pending = fetch(`http://127.0.0.1:${f.cfg.port}/prepare-assignment`, { method: 'POST', headers: { authorization: 'Bearer secret', 'content-type': 'application/json', 'idempotency-key': 'disconnect' }, body: JSON.stringify(input()), signal: controller.signal });
    const disconnected = assert.rejects(pending, { name: 'AbortError' });
    for (let tries = 0; !f.counts.assignments && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(f.counts.assignments, 1);
    controller.abort(); await disconnected;
    const retry = await app.inject({ method: 'POST', url: '/prepare-assignment', headers: { ...headers, host: `localhost:${f.cfg.port}`, 'idempotency-key': 'disconnect' }, payload: input() });
    assert.equal(retry.json().stage, 'succeeded', retry.body);
    assert.equal(f.counts.assignments, 1); assert.equal(f.counts.downloads, 1); assert.equal(f.counts.writes, 0);
  } finally { await app.close(); await f.close(); }
});

test('active durable preparation outlives the queue waiting timeout without a false terminal failure', async () => {
  const f = await preparationFixture(); f.cfg.queueWaitMs = 50; f.setDelay(250);
  const app = await createService(f.adapter, f.cfg, 'secret');
  try {
    const post = (waitSeconds: number) => app.inject({ method: 'POST', url: '/prepare-assignment', headers: { ...headers, 'idempotency-key': 'durable-deadline' }, payload: { ...input(), waitSeconds } });
    const first = await post(0);
    for (let tries = 0; !f.counts.assignments && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(f.counts.assignments, 1);
    await new Promise(resolve => setTimeout(resolve, 80));
    const saved = JSON.parse(await readFile(join(f.cfg.stateDir, 'operations', `${first.json().operationId}.json`), 'utf8'));
    assert.equal(saved.stage, 'running');
    const retry = await post(1);
    assert.equal(retry.json().stage, 'succeeded', retry.body);
    assert.equal(retry.json().operationId, first.json().operationId);
    assert.equal(f.counts.assignments, 1); assert.equal(f.counts.downloads, 1);
  } finally { await app.close(); await f.close(); }
});

test('nonblocking readback of completed preparation never waits behind another browser job', async () => {
  const f = await serviceFixture();
  try {
    const first = (await f.post('ready')).json(); assert.equal(first.stage, 'succeeded');
    f.setDelay(250);
    await f.post('busy', { waitSeconds: 0, attachmentIds: [] });
    for (let tries = 0; f.counts.assignments < 2 && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(f.counts.assignments, 2);
    const start = performance.now();
    const pending = await f.app.inject({ url: `/operations/${first.operationId}?waitSeconds=0`, headers });
    assert.ok(performance.now() - start < 150, pending.body);
    assert.equal(pending.json().resultPending, true);
    assert.equal(pending.json().workStage, 'succeeded');
    assert.ok(!pending.body.includes(f.assignment.text!));
    let result;
    for (let tries = 0; tries < 100; tries++) {
      result = await f.app.inject({ url: `/operations/${first.operationId}?waitSeconds=1`, headers });
      if (result.statusCode !== 202) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(result);
    assert.equal(result.json().stage, 'succeeded', result.body);
    assert.equal(result.json().result.assignment.text, f.assignment.text);
    assert.equal(f.counts.downloads, 1);
  } finally { await f.close(); }
});
