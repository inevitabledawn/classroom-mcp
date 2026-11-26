import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { preparationFixture } from '../dist/preparation-fixture.js';
import { createService } from '../dist/service.js';
import { privateToken } from '../dist/private.js';
import { extractFile } from '../dist/context.js';

const exec = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

if (process.argv.includes('--compare')) {
  const runs = [];
  for (const args of [[], ['--macro']]) {
    const { stdout } = await exec(process.execPath, [script, ...args], { cwd: root, timeout: 60_000, maxBuffer: 1024 * 1024 });
    runs.push(JSON.parse(stdout));
  }
  const [before, after] = runs;
  assert.equal(before.rows.length, 4);
  assert.equal(after.rows.length, before.rows.length);
  for (let n = 0; n < before.rows.length; n++) {
    const a = before.rows[n], b = after.rows[n];
    assert.equal(a.workflow, b.workflow);
    assert.equal(a.cache, b.cache);
    assert.equal(a.evidenceSha256, b.evidenceSha256, 'required source evidence must match');
    for (const row of [a, b]) {
      assert.equal(row.adapterCalls.writes, 0);
      assert.equal(row.adapterCalls.downloads, row.workflow === 'exact-pdf' ? 1 : 0);
      assert.equal(row.localVisualReads, row.workflow === 'exact-pdf' ? 2 : 0);
    }
    assert.equal(b.mcpCalls, 1);
    assert.equal(b.restCalls, 1);
    assert.equal(b.extractionCalls, b.workflow === 'exact-pdf' && b.cache === 'cold' ? 1 : 0);
  }
  process.stdout.write(JSON.stringify({ schemaVersion: 2, measuredAt: new Date().toISOString(),
    environment: { node: process.version, platform: process.platform, arch: process.arch }, before, after }, null, 2) + '\n');
} else {
  // Counts transport traffic and local evidence reads, never source contents or account IDs.
  const macro = process.argv.includes('--macro');
  const rows = [];
  for (const files of [false, true]) {
    const fixture = await preparationFixture();
    if (!files) fixture.assignment.teacherAttachments = [];
    const app = await createService(fixture.adapter, fixture.cfg, await privateToken(fixture.cfg.stateDir));
    let restCalls = 0;
    app.addHook('onRequest', async () => { restCalls++; });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = app.server.address().port;
    fixture.cfg.port = port;
    const client = new Client({ name: 'synthetic-preparation-benchmark', version: '1' });
    let peakRssKiB = 0, memorySamples = 0;
    const sample = () => new Promise(resolveSample => execFile('/bin/ps', ['-axo', 'pid=,ppid=,rss='], (error, stdout) => {
      if (!error) {
        memorySamples++;
        const processes = stdout.trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
        const tree = new Set([process.pid]); let previous = -1;
        while (previous !== tree.size) { previous = tree.size; for (const [pid, ppid] of processes) if (tree.has(ppid)) tree.add(pid); }
        peakRssKiB = Math.max(peakRssKiB, processes.filter(([pid]) => tree.has(pid)).reduce((sum, [, , rss]) => sum + rss, 0));
      }
      resolveSample();
    }));
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'dist/mcp.js')],
        env: { PATH: process.env.PATH ?? '', CLASSROOM_ROLE: 'student', CLASSROOM_STATE_DIR: fixture.cfg.stateDir, CLASSROOM_PORT: String(port) }, stderr: 'pipe' }));
      // Report cold and warm with identical fresh-instruction/fresh-byte requirements.
      for (const cache of ['cold', 'warm']) {
        let mcpCalls = 0, responseBytes = 0, fileReads = 0, extractionCalls = 0, visualReads = 0, localTextBytes = 0, localVisualBytes = 0;
        const before = { ...fixture.counts }; const restBefore = restCalls;
        peakRssKiB = 0; memorySamples = 0;
        let sampling = Promise.resolve();
        const timer = setInterval(() => { sampling = sampling.then(sample); }, 20);
        try {
          await sample(); const start = performance.now();
          const call = async (name, args) => {
            mcpCalls++;
            const response = await client.callTool({ name, arguments: args });
            assert.notEqual(response.isError, true, JSON.stringify(response));
            responseBytes += Buffer.byteLength(response.content[0].text);
            return JSON.parse(response.content[0].text);
          };
          const finish = async handle => {
            let operation = handle;
            while (!['succeeded', 'failed', 'outcome_unknown'].includes(operation.stage)) operation = await call('operation', { operationId: handle.operationId, waitSeconds: 25 });
            assert.equal(operation.stage, 'succeeded'); return operation.result;
          };
          let assignment, units = [], originalSha256 = null;
          if (macro) {
            const prepared = await finish(await call('prepare_assignment', { courseId: 'course', assignmentId: 'exact', attachmentIds: files ? ['pdf'] : [], idempotencyKey: `${cache}-${files}` }));
            assignment = { ...prepared.assignment, id: prepared.assignment.assignmentId, teacherAttachments: prepared.attachments.map(({ selected, ...file }) => file) };
            units = prepared.files.flatMap(file => file.content?.units ?? []);
            assert.equal(prepared.complete, true);
            extractionCalls = prepared.summary.extractionRuns;
            originalSha256 = prepared.files[0]?.sha256 ?? null;
          } else {
            assignment = await call('assignment', { courseId: 'course', assignmentId: 'exact', view: 'materials', refresh: true });
            if (files) {
              const download = await finish(await call('download', { courseId: 'course', assignmentId: 'exact', attachmentId: 'pdf', format: 'original', idempotencyKey: `${cache}-pdf` }));
              extractionCalls++;
              const directory = await mkdtemp(join(fixture.root, 'legacy-extraction-'));
              await extractFile(download.path, 'pdf', directory);
              fileReads++;
              const extracted = await readFile(join(directory, 'extraction.json'));
              localTextBytes += extracted.byteLength;
              const extraction = JSON.parse(extracted.toString('utf8'));
              originalSha256 = download.sha256;
              units = extraction.units.map(unit => ({ ...unit, images: unit.images.map(image => join(directory, image)) }));
            }
          }
          assert.equal(assignment.text, fixture.assignment.text);
          assert.equal(assignment.title, fixture.assignment.title);
          assert.equal(assignment.id, fixture.assignment.id);
          assert.equal(assignment.courseId, fixture.assignment.courseId);
          assert.equal(assignment.sourceUrl, fixture.assignment.sourceUrl);
          assert.deepEqual(assignment.teacherAttachments, fixture.assignment.teacherAttachments);
          if (files) { assert.equal(units.length, 2); assert.match(units[0].text, /Exact source formula x > 0/); assert.equal(units[1].text.trim(), ''); }
          // Reading a PNG is evidence access only, not a claim of human/model visual review.
          const evidence = [];
          for (const unit of units) {
            const images = [];
            for (const path of unit.images) { const bytes = await readFile(path); assert.equal(bytes.subarray(1, 4).toString(), 'PNG'); visualReads++; localVisualBytes += bytes.byteLength; images.push(hash(bytes)); }
            evidence.push({ label: unit.label, text: unit.text, notes: unit.notes, images });
          }
          const evidenceSha256 = hash(JSON.stringify({ id: assignment.id, courseId: assignment.courseId, title: assignment.title, text: assignment.text,
            sourceUrl: assignment.sourceUrl, attachments: assignment.teacherAttachments, originalSha256, units: evidence }));
          const elapsedMs = Math.round(performance.now() - start);
          await sample();
          rows.push({ workflow: files ? 'exact-pdf' : 'exact-no-files', cache, mcpCalls, restCalls: restCalls - restBefore, responseBytes,
            extractionCalls, localTextReads: fileReads, localVisualReads: visualReads, localTextBytes, localVisualBytes, evidenceSha256, elapsedMs,
            sampledPeakProcessTreeRssKiB: memorySamples ? peakRssKiB : null, memorySamples,
            adapterCalls: Object.fromEntries(Object.entries(fixture.counts).map(([key, value]) => [key, value - before[key]])) });
        } finally { clearInterval(timer); await sampling; }
      }
    } finally { await client.close(); await app.close(); await fixture.close(); }
  }
  process.stdout.write(JSON.stringify({ schemaVersion: 1, implementation: macro ? 'macro' : 'legacy', fixture: 'synthetic-two-page-pdf-v1',
    freshness: 'Fresh instructions and selected bytes on every run; unchanged extraction may be reused.',
    limitations: ['Synthetic adapter: browser navigation/download counts and live authentication latency are unmeasured.',
      'Memory is sampled process-tree RSS including SDK/service, MCP child, extraction and ps; not a hard peak bound.',
      'MCP responseBytes count JSON text payloads, not protocol frames. File/image bytes are separate; PNG reads do not establish visual review.',
      'No client token usage or account quota data; response bytes are not billed tokens.',
      'Only exact no-file/PDF success workflows; ambiguous lookup, topic and teacher costs remain outside this slice.'], rows }, null, 2) + '\n');
}
