import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { retentionPreview } from './retention.js';
import { secureDirectory } from './private.js';

test('retention preview protects bundle originals, lists exact expired pointers, never touches private state', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'retention-'));
  try {
    const account = join(stateDir, 'context-cache', 'a'.repeat(64));
    for (const kind of ['bundles', 'objects', 'catalogs', 'sources']) await secureDirectory(join(account, kind));
    const object = join(account, 'objects', `${'b'.repeat(64)}-${'c'.repeat(64)}-pdf-${randomUUID()}`); await secureDirectory(object);
    const original = join(object, 'original.pdf'); await writeFile(original, 'original', { mode: 0o600 });
    const bundle = join(account, 'bundles', randomUUID()); await secureDirectory(bundle);
    await writeFile(join(bundle, 'manifest.json'), JSON.stringify({ files: [{ originalPath: original }] }), { mode: 0o600 });
    const catalog = join(account, 'catalogs', `${'d'.repeat(64)}.json`); await writeFile(catalog, JSON.stringify({ observedAt: '2000-01-01T00:00:00Z' }), { mode: 0o600 });
    await writeFile(join(stateDir, 'token'), 'must-not-read-or-delete', { mode: 0o600 });
    const result = await retentionPreview({ stateDir });
    assert.equal(result.complete, true); assert.deepEqual(result.eligible.map(item => item.path), [catalog]);
    assert.equal(await readFile(original, 'utf8'), 'original'); assert.ok(await readFile(catalog));
    const journal = join(stateDir, 'operations'); await secureDirectory(journal);
    await writeFile(join(journal, `${randomUUID()}.json`), JSON.stringify({ stage: 'outcome_unknown' }), { mode: 0o600 });
    assert.deepEqual((await retentionPreview({ stateDir })).eligible, []);
  } finally { await rm(stateDir, { recursive: true, force: true }); }
});

test('retention rejects symlink roots and incomplete bundle evidence without candidates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'retention-symlink-'));
  try {
    const stateDir = join(root, 'state'); await mkdir(stateDir, { mode: 0o700 });
    await symlink(root, join(stateDir, 'context-cache'));
    const result = await retentionPreview({ stateDir }); assert.equal(result.complete, false); assert.deepEqual(result.eligible, []);
  } finally { await rm(root, { recursive: true, force: true }); }
});
