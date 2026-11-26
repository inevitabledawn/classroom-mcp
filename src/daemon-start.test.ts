import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('daemon reports journal_corrupt instead of a generic startup failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-daemon-start-'));
  try {
    const state = join(root, 'state');
    const operations = join(state, 'operations');
    await mkdir(operations, { recursive: true, mode: 0o700 });
    await writeFile(join(operations, '00000000-0000-4000-8000-000000000001.json'), '{not json', { mode: 0o600 });
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('CLASSROOM_')));
    const result = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'daemon.js')], {
      env: { ...env, CLASSROOM_STATE_DIR: state, CLASSROOM_PORT: String(49000 + Math.floor(Math.random() * 1000)) },
      encoding: 'utf8', timeout: 15_000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stderr.trim(), 'journal_corrupt');
  } finally { await rm(root, { recursive: true, force: true }); }
});
