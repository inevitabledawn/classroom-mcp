import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { preparationFixture, fixtureAttachment, fixturePdf } from '../dist/preparation-fixture.js';
import { preparationInput, prepareAssignment } from '../dist/preparation.js';

const exec = promisify(execFile);
const rows = [];
for (const scenario of ['three-large-pdfs', 'office-long-text', 'office-oversized-xml']) {
  const f = await preparationFixture();
  try {
    if (scenario === 'three-large-pdfs') {
      f.assignment.teacherAttachments = ['one', 'two', 'three'].map(id => fixtureAttachment(id));
      f.setBytes(fixturePdf(Array.from({ length: 180 }, (_, n) => `Synthetic resource page ${n + 1}`)));
    } else {
      const path = join(f.root, 'source.docx');
      await exec('/usr/bin/python3', ['-c', `import sys,zipfile
size=int(sys.argv[2])
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
 z.writestr('[Content_Types].xml','<Types/>')
 z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>'+('X'*size)+'</w:t></w:r></w:p></w:document>')`, path, scenario === 'office-long-text' ? '500000' : String(9 * 1024 * 1024)]);
      f.setBytes(await readFile(path)); f.assignment.teacherAttachments[0].name = 'source.docx';
      f.assignment.teacherAttachments[0].mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }
    let peak = null, samples = 0, sampling = Promise.resolve();
    const sample = async () => {
      try {
        const { stdout } = await exec('/bin/ps', ['-axo', 'pid=,ppid=,rss=']);
        const processes = stdout.trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));
        const tree = new Set([process.pid]); let previous;
        do { previous = tree.size; for (const [pid, ppid] of processes) if (tree.has(ppid)) tree.add(pid); } while (previous !== tree.size);
        peak = Math.max(peak ?? 0, processes.filter(([pid]) => tree.has(pid)).reduce((sum, [, , rss]) => sum + rss, 0)); samples++;
      } catch { /* Missing RSS samples remain unknown. */ }
    };
    await sample(); const timer = setInterval(() => { sampling = sampling.then(sample); }, 20);
    try {
      const start = performance.now();
      const input = preparationInput.parse({ courseId: 'course', assignmentId: 'exact', attachmentIds: f.assignment.teacherAttachments.map(file => file.id) });
      const result = await prepareAssignment(f.adapter, f.cfg, 'synthetic-account', input, randomUUID());
      const elapsedMs = Math.round(performance.now() - start);
      clearInterval(timer); await sampling; await sample();
      const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'));
      const files = manifest.files;
      assert.equal(f.counts.writes, 0);
      assert.ok(files.every(file => file.originalPath), 'rejected extraction must retain original paths');
      if (scenario !== 'office-long-text') assert.equal(result.complete, false);
      if (scenario === 'office-long-text') assert.equal(result.complete, true);
      const units = files.reduce((sum, file) => sum + file.units, 0);
      assert.ok(units <= 200);
      if (peak !== null) assert.ok(peak < 1024 * 1024, 'controlled fixture sampled tree RSS exceeded 1 GiB');
      assert.ok(elapsedMs < 180_000);
      rows.push({ scenario, complete: result.complete, units, elapsedMs, sampledPeakProcessTreeRssKiB: peak, memorySamples: samples,
        files: files.map(({ status, complete, units, warnings, size }) => ({ status, complete, units, warnings, size })), adapterCalls: f.counts });
    } finally { clearInterval(timer); await sampling; }
  } finally { await f.close(); }
}
process.stdout.write(JSON.stringify({ schemaVersion: 1, measuredAt: new Date().toISOString(), environment: { node: process.version, platform: process.platform, arch: process.arch },
  qualification: 'Controlled synthetic acceptance: sampled process-tree RSS below 1 GiB and wall time below 180 seconds; not a universal peak-memory bound or historical OOM diagnosis.',
  limitations: ['macOS does not accept the attempted RLIMIT_DATA setting (EINVAL); no hard macOS RSS cap is claimed.', 'Linux extractors set address/data/file limits; both platforms bound source bytes, units, image dimensions/pixels, extracted text and subprocess time.', 'Sampling can miss short-lived peaks. No browser profile, live account, model tokens or source contents are recorded.'], rows }, null, 2) + '\n');
