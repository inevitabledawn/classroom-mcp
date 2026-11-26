import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workerMemory } from './worker-memory.js';

test('memory snapshots validate fields, age and gateway port', async () => {
  const root = await mkdtemp(join(tmpdir(), 'worker-memory-'));
  const value = { observedAt: new Date().toISOString(), state: 'active', result: 'success', usedBytes: 950, limitBytes: 1000, percent: 95, pressure: 'critical', lastOomAt: null };
  try {
    await writeFile(join(root, '47331.json'), JSON.stringify(value));
    assert.equal((await workerMemory(47331, root))?.stale, false);
    assert.equal(await workerMemory(47330, root), null);
    assert.equal(await workerMemory(47332, root), null);
    await writeFile(join(root, '47331.json'), JSON.stringify({ ...value, observedAt: new Date(Date.now()-60000).toISOString() }));
    assert.equal((await workerMemory(47331, root))?.stale, true);
    await writeFile(join(root, '47331.json'), JSON.stringify({ ...value, secret: 'must-not-pass' }));
    assert.equal(await workerMemory(47331, root), null);
    await writeFile(join(root, '47331.json'), JSON.stringify({ ...value, state: 'x'.repeat(5000) }));
    assert.equal(await workerMemory(47331, root), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});
