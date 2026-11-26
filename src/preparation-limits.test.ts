import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imagePixels, preparationLimits } from './preparation-limits.js';
import { extractFile } from './context.js';
import { preparationFixture, fixturePdf, fixturePng } from './preparation-fixture.js';
import { prepareAssignment, preparationInput } from './preparation.js';
import { randomUUID } from 'node:crypto';

test('image bounds reject oversized or partial headers without decoding image content', () => {
  assert.equal(imagePixels(fixturePng), 1);
  const bomb = Buffer.from(fixturePng); bomb.writeUInt32BE(100_000, 16);
  for (const bytes of [bomb, Buffer.from([137, 80, 78]), Buffer.from([255, 216, 255])]) assert.throws(() => imagePixels(bytes), /image_pixel_limit/);
});

test('PDF unit/pixel budgets retain honest partial results and all source bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'preparation-limits-'));
  try {
    const source = join(dir, 'original.pdf'); const bytes = fixturePdf(['One', 'Two', 'Three']); await writeFile(source, bytes);
    const value = await extractFile(source, 'pdf', join(dir, 'out'), { units: 2, pixels: preparationLimits.pixels, durationMs: 30_000 });
    assert.equal(value.complete, false); assert.equal(value.units.length, 2); assert.ok(value.warnings.includes('page_limit_2'));
    assert.deepEqual(await readFile(source), bytes);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('corrupt cached visuals are re-extracted from freshly validated originals', async () => {
  const f = await preparationFixture();
  const input = preparationInput.parse({ courseId: 'course', assignmentId: 'exact', attachmentIds: ['pdf'] });
  try {
    const first = await prepareAssignment(f.adapter, f.cfg, 'synthetic-account', input, randomUUID());
    const path = ((first.files![0].content as { units: { images: string[] }[] }).units[0].images[0]);
    await writeFile(path, fixturePng);
    const second = await prepareAssignment(f.adapter, f.cfg, 'synthetic-account', { ...input, freshness: 'snapshot' }, randomUUID());
    assert.equal(second.summary.cacheHits, 0); assert.equal(second.summary.extractionRuns, 1); assert.equal(second.complete, true);
    const newPath = (second.files![0].content as { units: { images: string[] }[] }).units[0].images[0];
    assert.notEqual(newPath, path);
    assert.deepEqual(await readFile(path), fixturePng);
    assert.notDeepEqual(await readFile(newPath), fixturePng);
  } finally { await f.close(); }
});
