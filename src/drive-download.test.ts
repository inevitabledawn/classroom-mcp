import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { driveDownload } from './drive-download.js';

function viewer(download: object) {
  const calls = { closed: 0, detached: 0 };
  const guard = {
    send: async () => ({ frameTree: { frame: { id: 'main' } } }), on: () => {},
    detach: async () => { calls.detached++; },
  };
  const page = {
    context: () => ({ newCDPSession: async () => guard }),
    goto: async () => {}, waitForEvent: async () => download,
    close: async () => { calls.closed++; },
  } as unknown as Page;
  return { page, calls };
}

test('a download that starts but never finishes is cancelled and releases its viewer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  let cancelled = 0, deleted = 0;
  const v = viewer({
    failure: () => { started(); return new Promise(() => {}); },
    cancel: async () => { cancelled++; }, delete: async () => { deleted++; },
  });
  const result = driveDownload(v.page, 'https://docs.google.com/document/d/file/edit', async () => {}, 'pdf');
  const rejected = assert.rejects(result, { code: 'download_timeout' });
  await waiting;
  t.mock.timers.tick(120_000);
  await rejected;
  assert.equal(cancelled, 1);
  assert.equal(deleted, 1);
  assert.deepEqual(v.calls, { closed: 1, detached: 1 });
});

test('blocked navigation cancels an in-flight download and releases its viewer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let paused!: (event: unknown) => void;
  let cancelled = 0, closed = 0, detached = 0, unhandled = 0;
  const onUnhandled = () => { unhandled++; };
  process.on('unhandledRejection', onUnhandled);
  const download = {
    failure: () => new Promise(() => {}), cancel: async () => { cancelled++; },
    delete: async () => {}, path: async () => '', suggestedFilename: () => 'x',
  };
  const guard = {
    send: async (method: string) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
      if (method === 'Fetch.enable') setTimeout(() => paused({ frameId: 'main', requestId: '1', request: { url: 'https://accounts.google.com/signin' } }), 0);
      return {};
    },
    on: (_event: string, handler: (event: unknown) => void) => { paused = handler; },
    detach: async () => { detached++; },
  };
  const page = {
    context: () => ({ newCDPSession: async () => guard }),
    goto: async () => {}, waitForEvent: async () => download,
    close: async () => { closed++; },
  } as unknown as Page;
  try {
    const result = driveDownload(page, 'https://docs.google.com/document/d/file/edit', async () => {}, 'pdf');
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(0);
    await assert.rejects(result, { code: 'drive_login_required' });
    assert.deepEqual({ cancelled, closed, detached }, { cancelled: 1, closed: 1, detached: 1 });
    t.mock.timers.tick(120_000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(unhandled, 0);
  } finally { process.off('unhandledRejection', onUnhandled); }
});

test('completed download returns its original bytes and removes the browser temporary copy', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = await mkdtemp(join(tmpdir(), 'drive-download-'));
  try {
    const path = join(root, 'answer.pdf'), bytes = Buffer.from('%PDF-1.4\nanswer');
    await writeFile(path, bytes);
    let deleted = 0, cancelled = 0;
    const v = viewer({
      failure: async () => null, path: async () => path, suggestedFilename: () => 'answer.pdf',
      cancel: async () => { cancelled++; }, delete: async () => { deleted++; },
    });
    const result = await driveDownload(v.page, 'https://docs.google.com/document/d/file/edit', async () => {}, 'pdf');
    assert.deepEqual(result.bytes, bytes);
    assert.equal(result.filename, 'answer.pdf');
    assert.equal(deleted, 1);
    t.mock.timers.tick(120_000);
    assert.equal(cancelled, 0);
    assert.deepEqual(v.calls, { closed: 1, detached: 1 });
  } finally { await rm(root, { recursive: true, force: true }); }
});
