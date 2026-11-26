import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { reviewFixture } from './review-fixture.js';
import { fixtureAttachment } from './preparation-fixture.js';
import { prepareReview, reviewInput, sourceGradeReadiness } from './review.js';
import { createService } from './service.js';
import { privateToken } from './private.js';


const input = () => reviewInput.parse({ courseId: 'course', assignmentId: 'exact', studentId: 'student', teacherAttachmentIds: ['shared'], studentAttachmentIds: ['shared'] });

test('review preparation preserves distinct ownership and exact work without student routes or grade writes', async () => {
  const f = await reviewFixture();
  try {
    const result = await prepareReview(f.adapter, f.cfg, 'synthetic-account', input(), randomUUID());
    assert.equal(result.assignment.text, f.reviewAssignment.text);
    assert.equal(result.work.text, f.work.text);
    assert.equal(result.assignment.criteria, null);
    assert.equal(result.complete, true);
    assert.deepEqual(result.files!.map(file => file.owner), ['teacher', 'student']);
    assert.notEqual(result.files![0].sha256, result.files![1].sha256);
    assert.match(await readFile(result.contextPath, 'utf8'), /Teacher source requirements/);
    assert.equal(f.counts.assignments + f.counts.courses + f.counts.indexes + f.counts.downloads + f.counts.writes, 0);
    assert.equal(f.reviewCounts.assignment, 1); assert.equal(f.reviewCounts.work, 1);
    const snapshot = await prepareReview(f.adapter, f.cfg, 'synthetic-account', { ...input(), freshness: 'snapshot' }, randomUUID());
    assert.equal(snapshot.summary.cacheHits, 2);
  } finally { await f.close(); }
});

test('source grade readiness routes every format without claiming unsupported browser review', () => {
  const base = fixtureAttachment('x');
  const ready = (name: string, kind: typeof base.kind, sourceUrl: string | null = null, evidence?: string) =>
    sourceGradeReadiness({ ...base, name, kind, sourceUrl }, evidence);
  assert.equal(ready('answer.pdf', 'drive_binary', null, 'text_extracted'), 'agent_inspection_required');
  assert.equal(ready('answer.pptx', 'drive_binary', null, 'text_extracted'), 'layout_render_required');
  assert.equal(ready('answer.docx', 'drive_binary', null, 'text_extracted'), 'layout_render_required');
  assert.equal(ready('answer.xlsx', 'drive_binary', null, 'text_extracted'), 'agent_inspection_required');
  assert.equal(ready('answer.js', 'drive_binary', null, 'text_extracted'), 'agent_inspection_required');
  assert.equal(ready('answer.mp3', 'drive_binary', null, 'unsupported'), 'manual_or_unsupported');
  assert.equal(ready('answer.zip', 'drive_binary', null, 'unsupported'), 'manual_or_unsupported');
  assert.equal(ready('answer.doc', 'drive_binary', null, 'unsupported'), 'manual_or_unsupported');
  assert.equal(ready('answer.pdf', 'drive_binary', null, 'unreadable'), 'evidence_incomplete');
  assert.equal(ready('answer.pdf', 'drive_binary', null, undefined), 'evidence_incomplete');
  assert.equal(ready('website', 'external_link', null), 'manual_or_unsupported');
  assert.equal(ready('website', 'external_link', 'javascript:alert(1)'), 'manual_or_unsupported');
  assert.equal(ready('website', 'external_link', 'https://user:pass@example.test/work'), 'manual_or_unsupported');
  assert.equal(ready('website', 'external_link', 'not a url'), 'manual_or_unsupported');
  assert.equal(ready('website', 'external_link', 'https://example.test/work'), 'isolated_browser_required');
});

test('review marks selected evidence by required inspection mode and never grade-ready', async () => {
  const f = await reviewFixture();
  try {
    const result = await prepareReview(f.adapter, f.cfg, 'synthetic-account', input(), randomUUID());
    assert.equal(result.assessment.status, 'not_performed');
    assert.equal(result.assessment.gradeReadiness, 'not_assessed');
    const studentCheck = result.assessment.checks.find(check => check.owner === 'student');
    assert.equal(studentCheck?.gradeReadiness, 'agent_inspection_required');
    f.work.attachments = [{ ...f.work.attachments[0], name: 'answer.mp3', mimeType: 'audio/mpeg', availableDownloadFormats: [] }];
    const media = await prepareReview(f.adapter, f.cfg, 'synthetic-account', { ...input(), teacherAttachmentIds: [], studentAttachmentIds: ['shared'] }, randomUUID());
    assert.equal(media.assessment.checks.find(check => check.owner === 'student')?.gradeReadiness, 'manual_or_unsupported');
    assert.equal(media.assessment.status, 'not_performed');
  } finally { await f.close(); }
});
test('review target, owner and missing selected file conflicts fail before downloads', async () => {
  const f = await reviewFixture();
  try {
    f.work.studentId = 'other';
    await assert.rejects(prepareReview(f.adapter, f.cfg, 'synthetic-account', input(), randomUUID()), { code: 'state_conflict' });
    f.work.studentId = 'student';
    await assert.rejects(prepareReview(f.adapter, f.cfg, 'synthetic-account', { ...input(), studentAttachmentIds: ['missing'] }, randomUUID()), { code: 'attachment_unavailable' });
    assert.equal(f.reviewCounts.teacherDownloads + f.reviewCounts.studentDownloads, 0);
    await assert.rejects(prepareReview(f.adapter, { ...f.cfg, role: 'student' }, 'synthetic-account', input(), randomUUID()), { code: 'role_forbidden' });
  } finally { await f.close(); }
});

test('teacher MCP prepares inline once, blocks student tool discovery, and account changes cannot retrieve its result', async () => {
  const f = await reviewFixture();
  const app = await createService(f.adapter, f.cfg, await privateToken(f.cfg.stateDir));
  await app.listen({ host: '127.0.0.1', port: 0 }); f.cfg.port = (app.server.address() as { port: number }).port;
  const client = new Client({ name: 'review-fixture', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.js')], env: { CLASSROOM_ROLE: 'teacher', CLASSROOM_STATE_DIR: f.cfg.stateDir, CLASSROOM_PORT: String(f.cfg.port) }, stderr: 'pipe' }));
    const names = (await client.listTools()).tools.map(tool => tool.name);
    assert.ok(names.includes('prepare_review')); assert.ok(!names.includes('prepare_assignment') && !names.includes('resolve_assignment'));
    assert.ok(!names.some(name => /comment/i.test(name)), 'automatic comment posting must remain unavailable');
    const args = { ...input(), idempotencyKey: 'review-once' };
    const first = await client.callTool({ name: 'prepare_review', arguments: args });
    assert.notEqual(first.isError, true);
    const result = JSON.parse((first.content[0] as { text: string }).text);
    assert.equal(result.stage, 'succeeded'); assert.equal(result.result.work.studentId, 'student');
    const retry = await client.callTool({ name: 'prepare_review', arguments: args });
    assert.equal(JSON.parse((retry.content[0] as { text: string }).text).operationId, result.operationId);
    assert.equal(f.reviewCounts.studentDownloads, 1);
    f.setSession({ state: 'authenticated', accountId: 'other-account', accountBound: true, lastAccessProof: new Date().toISOString(), browserAvailable: true });
    const denied = await client.callTool({ name: 'operation', arguments: { operationId: result.operationId } });
    assert.equal(denied.isError, true);
    assert.equal((denied.content[0] as { text: string }).text, 'account_mismatch');
    assert.equal(f.counts.writes, 0);
  } finally { await client.close(); await app.close(); await f.close(); }
});
