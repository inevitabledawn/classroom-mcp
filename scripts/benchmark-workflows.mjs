import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { preparationFixture, fixturePng } from '../dist/preparation-fixture.js';
import { reviewFixture } from '../dist/review-fixture.js';
import { createService } from '../dist/service.js';
import { privateToken } from '../dist/private.js';
import { extractFile } from '../dist/context.js';

const exec = promisify(execFile);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const variant = process.argv.find(arg => arg.startsWith('--implementation='))?.split('=')[1];
if (!variant) {
  const reports = [];
  for (const implementation of ['legacy', 'macro']) {
    const { stdout } = await exec(process.execPath, [fileURLToPath(import.meta.url), `--implementation=${implementation}`], { cwd: root, timeout: 120_000, maxBuffer: 1024 * 1024 });
    reports.push(JSON.parse(stdout));
  }
  const [before, after] = reports;
  assert.equal(before.rows.length, 12); assert.equal(after.rows.length, 12);
  for (let n = 0; n < before.rows.length; n++) {
    const a = before.rows[n], b = after.rows[n];
    assert.equal(a.workflow, b.workflow); assert.equal(a.cache, b.cache);
    assert.equal(a.evidenceSha256, b.evidenceSha256, `source evidence differs: ${a.workflow}`);
    assert.equal(a.adapterCalls.writes + b.adapterCalls.writes, 0);
    assert.equal(a.localVisualReads, b.localVisualReads);
    if (b.workflow !== 'topic') assert.equal(b.mcpCalls, 1);
  }
  process.stdout.write(JSON.stringify({ schemaVersion: 1, measuredAt: new Date().toISOString(), environment: { node: process.version, platform: process.platform, arch: process.arch }, before, after }, null, 2) + '\n');
} else {
  assert.ok(['legacy', 'macro'].includes(variant));
  const rows = [];
  for (const workflow of ['image', 'ambiguous', 'topic', 'review', 'expired-login', 'partial-pdf']) {
    const f = workflow === 'review' ? await reviewFixture() : await preparationFixture();
    if (workflow === 'image') { f.assignment.teacherAttachments[0].name = 'image.png'; f.assignment.teacherAttachments[0].mimeType = 'image/png'; f.setBytes(fixturePng); }
    if (workflow === 'partial-pdf') f.setBytes(Buffer.from('%PDF-invalid'));
    if (workflow === 'expired-login') f.setSession({ state: 'login_required', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true });
    const app = await createService(f.adapter, f.cfg, await privateToken(f.cfg.stateDir));
    let restCalls = 0; app.addHook('onRequest', async () => { restCalls++; });
    await app.listen({ host: '127.0.0.1', port: 0 }); f.cfg.port = app.server.address().port;
    const client = new Client({ name: 'workflow-cost-fixture', version: '1' });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'dist/mcp.js')], env: { CLASSROOM_ROLE: f.cfg.role, CLASSROOM_STATE_DIR: f.cfg.stateDir, CLASSROOM_PORT: String(f.cfg.port) }, stderr: 'pipe' }));
      for (const cache of ['cold', 'warm']) {
        const metrics = { mcpCalls: 0, responseBytes: 0, localTextReads: 0, localTextBytes: 0, localVisualReads: 0, localVisualBytes: 0, extractionCalls: 0 };
        const counts = () => ({ ...f.counts, ...f.reviewCounts });
        const before = counts(), restBefore = restCalls;
        let peak = null, samples = 0, sampling = Promise.resolve();
        const sample = async () => {
          try {
            const { stdout } = await exec('/bin/ps', ['-axo', 'pid=,ppid=,rss=']);
            const processes = stdout.trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
            const tree = new Set([process.pid]); let previous;
            do { previous = tree.size; for (const [pid, ppid] of processes) if (tree.has(ppid)) tree.add(pid); } while (tree.size !== previous);
            peak = Math.max(peak ?? 0, processes.filter(([pid]) => tree.has(pid)).reduce((sum, [, , rss]) => sum + rss, 0)); samples++;
          } catch { /* An unavailable sampler stays unknown. */ }
        };
        const timer = setInterval(() => { sampling = sampling.then(sample); }, 20);
        const call = async (name, args) => {
          metrics.mcpCalls++;
          const reply = await client.callTool({ name, arguments: args });
          const text = reply.content.filter(item => item.type === 'text').map(item => item.text).join(''); metrics.responseBytes += Buffer.byteLength(text);
          return reply.isError ? { error: { code: /^[a-z_]+$/.test(text) ? text : 'unrecognized_error' } } : JSON.parse(text);
        };
        const finish = async operation => {
          for (let n = 0; !operation.error && !['succeeded', 'failed', 'outcome_unknown'].includes(operation.stage) && n < 10; n++) operation = await call('operation', { operationId: operation.operationId ?? operation.id, waitSeconds: 25 });
          return operation.error ? { error: operation.error } : operation.result;
        };
        const localJson = async path => { const bytes = await readFile(path); metrics.localTextReads++; metrics.localTextBytes += bytes.length; return JSON.parse(bytes); };
        const extracted = async (download, extension) => {
          if (download.error) return download;
          const dir = await mkdtemp(join(f.root, 'matrix-extraction-')); metrics.extractionCalls++;
          await copyFile(download.path, join(dir, `original.${extension}`));
          try { await extractFile(join(dir, `original.${extension}`), extension, dir); } catch (error) { return { units: [], error: { code: error.code } }; }
          const value = await localJson(join(dir, 'extraction.json'));
          return { units: value.units.map(unit => ({ ...unit, images: unit.images.map(name => join(dir, name)) })) };
        };
        try {
          await sample(); const start = performance.now();
          let evidence, units = [];
          const target = { courseId: 'course', assignmentId: 'exact' }, key = `${workflow}-${cache}`;
          if (workflow === 'ambiguous') {
            const value = variant === 'macro' ? await call('resolve_assignment', { courseId: 'course', title: 'Duplicate title' }) : await call('materials', { subject: 'Synthetic', topic: 'Duplicate title', courseId: 'course', refresh: true });
            const candidates = variant === 'macro' ? value.candidates : value.items.map(item => ({ id: item.assignmentId, title: item.title }));
            assert.equal(candidates.length, 2); assert.equal(value.complete, false);
            if (variant === 'macro') assert.equal(value.target, undefined);
            evidence = candidates.map(({ id, title }) => ({ id, title }));
          } else if (workflow === 'topic') {
            const value = await finish(await call('prepare_context', { subject: 'Synthetic', topic: 'Duplicate', courseId: 'course', refresh: true, idempotencyKey: key }));
            assert.ok(value.manifestPath);
            const manifest = await localJson(value.manifestPath); metrics.extractionCalls = manifest.summary.extractionRuns;
            for (const file of manifest.files) {
              const extraction = await localJson(file.extractionPath);
              units.push(...extraction.units.map(unit => ({ ...unit, images: unit.images.map(name => join(dirname(file.extractionPath), name)) })));
            }
            evidence = { lessons: manifest.lessons, hashes: manifest.files.map(file => file.sha256), complete: manifest.complete };
          } else if (workflow === 'review') {
            let assignment, work, hashes;
            if (variant === 'macro') {
              const result = await finish(await call('prepare_review', { ...target, studentId: 'student', teacherAttachmentIds: [], studentAttachmentIds: ['shared'], idempotencyKey: key }));
              assert.equal(result.complete, true); assignment = result.assignment; work = result.work;
              units = result.files.flatMap(file => file.content?.units ?? []); hashes = result.files.map(file => file.sha256); metrics.extractionCalls = result.summary.extractionRuns;
            } else {
              assignment = await call('teacher_assignment', target); work = await call('teacher_submission', { ...target, studentId: 'student' });
              const download = await finish(await call('teacher_download', { ...target, studentId: 'student', attachmentId: 'shared', idempotencyKey: key }));
              units = (await extracted(download, 'pdf')).units; hashes = [download.sha256];
            }
            evidence = { title: assignment.title, instructions: assignment.text, answer: work.text, grade: work.grade, state: work.state, hashes };
          } else {
            let assignment, hash = null, error = null;
            if (variant === 'macro') {
              const result = await finish(await call('prepare_assignment', { ...target, attachmentIds: workflow === 'expired-login' ? [] : ['pdf'], idempotencyKey: key }));
              if (result.error) error = result.error.code;
              else { assignment = result.assignment; units = result.files.flatMap(file => file.content?.units ?? []); hash = result.files[0].sha256; metrics.extractionCalls = result.summary.extractionRuns; if (!result.complete) error = 'extraction_failed'; }
            } else {
              assignment = await call('assignment', { ...target, view: 'materials', refresh: true });
              if (assignment.error) error = assignment.error.code;
              else {
                const download = await finish(await call('download', { ...target, attachmentId: 'pdf', format: 'original', idempotencyKey: key }));
                hash = download.sha256; const result = await extracted(download, workflow === 'image' ? 'png' : 'pdf'); units = result.units; error = result.error?.code ?? null;
              }
            }
            if (workflow === 'expired-login') assert.equal(error, 'login_required');
            if (workflow === 'partial-pdf') assert.equal(error, 'extraction_failed');
            evidence = { ...(assignment && !assignment.error ? { title: assignment.title, text: assignment.text } : {}), hash, error };
          }
          const visualEvidence = [];
          for (const unit of units) {
            const images = [];
            for (const path of unit.images) { const bytes = await readFile(path); images.push(sha(bytes)); metrics.localVisualReads++; metrics.localVisualBytes += bytes.length; }
            visualEvidence.push({ label: unit.label, text: unit.text, notes: unit.notes, images });
          }
          const elapsedMs = Math.round(performance.now() - start);
          clearInterval(timer); await sampling; await sample();
          rows.push({ workflow, cache, ...metrics, restCalls: restCalls - restBefore, elapsedMs, sampledPeakProcessTreeRssKiB: peak, memorySamples: samples,
            browserNavigations: null, browserDownloads: null, modelTokenUsage: null, visualInspection: 'not_measured', evidenceSha256: sha(JSON.stringify({ evidence, units: visualEvidence })),
            adapterCalls: Object.fromEntries(Object.entries(counts()).map(([name, value]) => [name, value - before[name]])) });
        } finally { clearInterval(timer); await sampling; }
      }
    } finally { await client.close(); await app.close(); await f.close(); }
  }
  process.stdout.write(JSON.stringify({ implementation: variant, scope: 'Synthetic SDK/REST workflow costs; source fixtures only.',
    limitations: ['PNG byte access is not model/human visual inspection.', 'Sampled process-tree RSS can miss peaks and includes ps.', 'Browser navigations/downloads, actual model file tools/tokens and live authentication are unmeasured.', 'Warm runs require new observations and selected bytes; extraction reuse is permitted after validation.'], rows }, null, 2) + '\n');
}
