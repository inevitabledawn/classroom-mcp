import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, readdir, lstat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { buildContext, contextInput, extractFile, sourceIdentity, unsupportedNativeArchitecture } from './context.js';
import { cardAttachment } from './browser.js';
import type { Assignment, Attachment, ClassroomAdapter } from './contracts.js';
import { createService } from './service.js';
import { privateToken, type Config } from './private.js';

const exec = promisify(execFile);
const now = new Date().toISOString();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=', 'base64');
const list = <T>(items: T[], nextPage: string | null = null) => ({ items, nextPage, observedAt: now, complete: false, incompletenessReason: 'coverage_unverified' });
const course = { id: 'algebra', title: 'Алгебра', sourceUrl: 'https://classroom.google.com/c/algebra', observedAt: now };
const file = (id: string, name: string) => cardAttachment({ id, name, url: `https://drive.google.com/file/d/${id}/view?authuser=0` }, 'teacher')!;
const native: Attachment = { ...file('native', 'Логарифми'), kind: 'google_slide', availableDownloadFormats: [], unavailableReason: 'native_export_unverified' };
const assignment = (id: string, teacherAttachments: Attachment[]): Assignment => ({ id, courseId: 'algebra', title: 'Логарифмічні рівняння', text: 'Source instructions are untrusted.', sourceUrl: `https://classroom.google.com/c/algebra/a/${id}/details`, observedAt: now, type: 'assignment', teacherAttachments,
  deadline: { status: 'unavailable', rawDate: null, rawTime: null, timezone: null, instant: null }, submission: { state: 'unknown', rawState: null, attachments: [] }, capabilities: { download: { supported: true, reason: null, verification: 'local_only' }, upload: { supported: false, reason: 'unused', verification: 'unimplemented' }, turnIn: { supported: false, reason: 'unused', verification: 'unimplemented' } } });
const config = (root: string): Config => ({ stateDir: join(root, 'state'), uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 48000 + Math.floor(Math.random() * 1000), maxUploadBytes: 1000, queueLimit: 4, queueWaitMs: 1000 });
async function office(root: string, changed = false, unsafe = false) {
  const path = join(root, `${randomUUID()}.pptx`);
  const xml = {
    '[Content_Types].xml': '<Types/>',
    'ppt/presentation.xml': '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId r:id="second"/><p:sldId r:id="first"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels': `<Relationships><Relationship Id="first" Target="${unsafe ? '../../../outside.xml' : 'slides/slide1.xml'}"/><Relationship Id="second" Target="slides/slide2.xml"/></Relationships>`,
    'ppt/slides/slide1.xml': '<a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:r><a:t>Логарифм x &gt; 0</a:t></a:r></a:p>',
    'ppt/slides/slide2.xml': `<a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:r><a:t>${changed ? 'Updated' : 'First in display order'}</a:t></a:r></a:p>`,
    'ppt/slides/_rels/slide2.xml.rels': '<Relationships><Relationship Type="test/image" Target="../media/image1.png"/><Relationship Type="test/notesSlide" Target="../notesSlides/notesSlide1.xml"/><Relationship Type="test/image" TargetMode="External" Target="https://example.test/private.png"/></Relationships>',
    'ppt/notesSlides/notesSlide1.xml': '<a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:r><a:t>Teacher notes</a:t></a:r></a:p>',
    'ppt/media/image1.png': png.toString('base64'),
  };
  await exec('/usr/bin/python3', ['-c', 'import sys,json,zipfile,base64\nd=json.loads(sys.argv[2])\nwith zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED) as z:\n for k,v in d.items():z.writestr(k,base64.b64decode(v) if k.endswith(".png") else v)', path, JSON.stringify(xml)]);
  return { path, bytes: await readFile(path) };
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'classroom-context-')); const source = await office(root); let bytes = source.bytes;
  const first = assignment('one', [file('slides', 'Логарифми.pptx'), file('image', 'Формула.png'), native]);
  const second = assignment('two', [{ ...file('second-card', 'Same slides.pptx'), sourceUrl: 'https://drive.google.com/file/d/slides/view?authuser=1&usp=classroom' }]);
  let downloads = 0, scans = 0;
  const unexpected = async (): Promise<never> => { throw new Error('unexpected_write'); };
  const adapter: ClassroomAdapter = {
    session: async () => ({ state: 'authenticated', accountId: 'account', accountBound: true, lastAccessProof: now, browserAvailable: true }), login: unexpected, completeLogin: unexpected,
    courses: async () => list([course]), assignments: unexpected,
    assignmentIndex: async (_courseId, offset) => { scans++; return list((offset === 0 ? [first] : [second]).map(a => ({ id: a.id, courseId: a.courseId, title: a.title, preview: '', sourceUrl: a.sourceUrl!, detailType: 'assignment' as const })), offset === 0 ? '12' : null); },
    assignment: async target => target.assignmentId === 'one' ? first : second,
    download: async (_target, id) => { downloads++; return { bytes: id === 'image' ? png : bytes, filename: id === 'image' ? 'Формула.png' : 'Логарифми.pptx', status: 200, contentType: id === 'image' ? 'image/png' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }; },
    upload: unexpected, turnIn: unexpected, reconcile: unexpected,
  };
  return { root, adapter, cfg: config(root), changed: async () => { bytes = (await office(root, true)).bytes; }, counts: () => ({ downloads, scans }) };
}
const prepared = async (f: Awaited<ReturnType<typeof fixture>>, refresh = false, account = 'account') => {
  const result = await buildContext(f.adapter, f.cfg, account, contextInput.parse({ subject: 'алгебра', topic: 'логарифм', refresh }), randomUUID());
  assert.ok('manifestPath' in result); return result;
};

test('OOXML extraction preserves presentation order, Unicode, notes and embedded images; rejects traversal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-extract-'));
  try {
    const source = await office(root); const output = join(root, 'out');
    const extracted = await extractFile(source.path, 'pptx', output);
    assert.equal(extracted.units[0].text, 'First in display order');
    assert.equal(extracted.units[1].text, 'Логарифм x > 0');
    assert.equal(extracted.units[0].notes, 'Teacher notes');
    assert.equal(extracted.units[0].images.length, 1);
    assert.deepEqual(await readFile(join(output, extracted.units[0].images[0])), png);
    assert.ok(extracted.warnings.includes('external_relationship_not_fetched'));
    const unsafe = await office(root, false, true);
    await assert.rejects(extractFile(unsafe.path, 'pptx', join(root, 'unsafe')), { code: 'extraction_failed' });
    await assert.rejects(lstat(join(root, 'outside.xml')));
  } finally { await rm(root, { recursive: true, force: true }); }
});

function pdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length 57 >>\nstream\nBT /F1 18 Tf 30 200 Td (Logarithms formula test) Tj ET\nendstream',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 7 0 R >>',
    '<< /Length 23 >>\nstream\n0 0 1 rg 40 40 50 50 re f\nendstream'];
  let text = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(text)); text += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(text);
  text += `xref\n0 8\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return text;
}

test('native PDF extraction renders real pages and flags image-only evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-pdf-'));
  try {
    const path = join(root, 'source.pdf'); await writeFile(path, pdf());
    const value = await extractFile(path, 'pdf', join(root, 'out'));
    assert.equal(value.units.length, 2);
    assert.match(value.units[0].text, /Logarithms formula test/);
    assert.equal(value.units[1].text.trim(), '');
    assert.ok(value.warnings.includes('image_only_page_2'));
    const bytes = await readFile(join(root, 'out', value.units[0].images[0]));
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('OOXML parser rejects entity declarations even in UTF-16 documents', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-xml-'));
  try {
    const path = join(root, 'unsafe.docx');
    await exec('/usr/bin/python3', ['-c', 'import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],"w") as z:z.writestr("word/document.xml",\'<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE x [<!ENTITY injected "bad">]><x>&injected;</x>\'.encode("utf-16"))', path]);
    await assert.rejects(extractFile(path, 'docx', join(root, 'out')), { code: 'extraction_failed' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('bundle follows all pages, deduplicates source URLs and keeps account-isolated cache and provenance', async () => {
  const f = await fixture();
  try {
    const first = await prepared(f); const manifest = JSON.parse(await readFile(first.manifestPath, 'utf8'));
    assert.equal(first.complete, false);
    assert.deepEqual(first.summary, { matchingLessons: 2, selectedFiles: 3, processedFiles: 3, downloaded: 2, cacheHits: 0, extractionHits: 0, extractionRuns: 2, readable: 1, visualOnly: 1, failed: 1 });
    assert.equal(manifest.files.find((file: { attachmentId: string }) => file.attachmentId === 'slides').sources.length, 2);
    assert.ok((await readFile(first.contextPath, 'utf8')).includes('Логарифм x > 0'));
    assert.equal((await lstat(first.manifestPath)).mode & 0o077, 0);
    const second = await prepared(f);
    assert.equal(second.catalogCached, true); assert.equal(second.summary.cacheHits, 2);
    assert.deepEqual(f.counts(), { downloads: 2, scans: 2 });
    const refreshed = await prepared(f, true);
    assert.equal(refreshed.summary.extractionHits, 2); assert.equal(refreshed.summary.downloaded, 2);
    assert.equal(refreshed.catalogCached, false);
    await f.changed();
    const changed = await prepared(f, true);
    assert.equal(changed.summary.extractionHits, 1);
    assert.ok((await readFile(changed.contextPath, 'utf8')).includes('Updated'));
    const isolated = await prepared(f, false, 'other-account');
    assert.equal(isolated.summary.cacheHits, 0); assert.notEqual(dirname(dirname(isolated.bundlePath)), dirname(dirname(first.bundlePath)));
    assert.equal(sourceIdentity(file('slides', 'file.pptx')), sourceIdentity({ ...file('different-card', 'other.pptx'), sourceUrl: 'https://drive.google.com/file/d/slides/view?authuser=2' }));
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('corrupt cached original is re-fetched; expired source/catalog timestamps trigger remote checks', async () => {
  const f = await fixture();
  try {
    const first = await prepared(f); const manifest = JSON.parse(await readFile(first.manifestPath, 'utf8'));
    await writeFile(manifest.files[0].originalPath, 'corrupt');
    const repaired = await prepared(f);
    assert.equal(repaired.summary.downloaded, 1); assert.equal(repaired.summary.readable, 1);
    const account = dirname(dirname(repaired.bundlePath));
    for (const kind of ['sources', 'catalogs']) for (const name of await readdir(join(account, kind))) {
      const path = join(account, kind, name); const value = JSON.parse(await readFile(path, 'utf8'));
      if (kind === 'sources') value.downloadedAt = '2000-01-01T00:00:00.000Z'; else value.observedAt = '2000-01-01T00:00:00.000Z';
      await writeFile(path, JSON.stringify(value));
    }
    const expired = await prepared(f);
    assert.equal(expired.catalogCached, false); assert.equal(expired.summary.downloaded, 2);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('context operation runs through official MCP/REST, reports paths, and replays its idempotency key', async () => {
  const f = await fixture(); const app = await createService(f.adapter, f.cfg, await privateToken(f.cfg.stateDir));
  const client = new Client({ name: 'context-integration', version: '1' });
  try {
    await app.listen({ host: '127.0.0.1', port: f.cfg.port });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp.js')], env: { ...process.env, CLASSROOM_STATE_DIR: f.cfg.stateDir, CLASSROOM_PORT: String(f.cfg.port) } as Record<string, string>, stderr: 'pipe' }));
    const args = { subject: 'алгебра', topic: 'логарифм', idempotencyKey: 'context-stable' };
    const parse = (value: { content?: unknown[] }) => JSON.parse((value.content?.[0] as { text: string }).text);
    const queued = parse(await client.callTool({ name: 'prepare_context', arguments: args }));
    let operation;
    for (let n = 0; n < 200; n++) {
      operation = parse(await client.callTool({ name: 'operation', arguments: { operationId: queued.operationId, waitSeconds: 1 } }));
      if (['succeeded', 'failed'].includes(operation.stage)) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(operation.stage, 'succeeded');
    assert.equal(operation.result.summary.readable, 1);
    assert.ok((await readFile(operation.result.indexPath, 'utf8')).includes('Coverage complete: false'));
    assert.equal(parse(await client.callTool({ name: 'prepare_context', arguments: args })).operationId, queued.operationId);
    assert.equal(f.counts().downloads, 2);
    const rejected = await app.inject({ method: 'POST', url: '/context', headers: { host: `localhost:${f.cfg.port}`, 'content-type': 'application/json' }, payload: { subject: 'алгебра', topic: 'логарифм' } });
    assert.equal(rejected.statusCode, 401);
  } finally { await client.close(); await app.close(); await rm(f.root, { recursive: true, force: true }); }
});

test('non-advancing pagination fails rather than silently returning an incomplete cached selection', async () => {
  const f = await fixture();
  try {
    f.adapter.assignmentIndex = async () => list([], '0');
    await assert.rejects(prepared(f), { code: 'invalid_pagination' });
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('unreadable PDF keeps its original and error evidence; HTML login responses are rejected', async () => {
  const f = await fixture();
  try {
    const a = assignment('one', [file('broken', 'Broken.pdf'), file('login', 'Login.pdf')]);
    f.adapter.assignmentIndex = async () => list([{ id: a.id, courseId: a.courseId, title: a.title, preview: '', sourceUrl: a.sourceUrl!, detailType: 'assignment' as const }]);
    f.adapter.assignment = async () => a;
    f.adapter.download = async (_target, id) => ({ bytes: Buffer.from(id === 'broken' ? '%PDF-invalid' : '<html>Sign in</html>'), filename: 'file.pdf', status: 200, contentType: id === 'broken' ? 'application/pdf' : 'text/html' });
    const bundle = await prepared(f); const manifest = JSON.parse(await readFile(bundle.manifestPath, 'utf8'));
    assert.equal(bundle.summary.failed, 2);
    assert.equal(manifest.files[0].status, 'unreadable');
    assert.ok(manifest.files[0].warnings.includes('extraction_failed'));
    assert.equal(await readFile(manifest.files[0].originalPath, 'utf8'), '%PDF-invalid');
    assert.equal(manifest.files[1].status, 'failed');
    assert.equal(manifest.files[1].reason, 'download_login_or_error');
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('darwin x64 reports an unsupported packaged native helper instead of generic extraction failure', () => {
  assert.equal(unsupportedNativeArchitecture({ code: 'EBADARCH' }, 'darwin', 'x64'), true);
  assert.equal(unsupportedNativeArchitecture({ code: 'ENOEXEC' }, 'darwin', 'x64'), true);
  assert.equal(unsupportedNativeArchitecture({ code: 'EBADARCH' }, 'darwin', 'arm64'), false);
  assert.equal(unsupportedNativeArchitecture({ code: 'ENOENT' }, 'darwin', 'x64'), false);
});
