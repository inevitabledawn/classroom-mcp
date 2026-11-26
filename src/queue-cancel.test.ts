import test from 'node:test';
import assert from 'node:assert/strict';
import { SerialQueue } from './queue.js';

test('expired active read requests cancellation and retains ownership until work settles', async () => {
  let release!: () => void; let cancellations = 0; let followingRan = false;
  const q = new SerialQueue(3, 25, async () => { cancellations++; });
  const read = q.runRead(() => new Promise<void>(resolve => { release = resolve; }));
  try {
    await assert.rejects(read, { code: 'queue_timeout' });
    assert.equal(cancellations, 1);
    const following = q.run(async () => { followingRan = true; });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(followingRan, false);
    release(); await following; assert.equal(followingRan, true);
  } finally { release?.(); await q.drain(); }
});

test('a queued read timeout never cancels the preceding write', async () => {
  let release!: () => void; let cancellations = 0;
  const q = new SerialQueue(3, 25, async () => { cancellations++; });
  const write = q.run(() => new Promise<void>(resolve => { release = resolve; }));
  try {
    await assert.rejects(q.runRead(async () => { throw Error('expired_read_must_not_start'); }), { code: 'queue_timeout' });
    assert.equal(cancellations, 0);
  } finally { release(); await write; await q.drain(); }
});

test('settled requests release their wait timers', async () => {
  const timers = () => process.getActiveResourcesInfo().filter(name => name === 'Timeout').length;
  const before = timers();
  const q = new SerialQueue(2, 60_000);
  await q.run(async () => {});
  await q.runRead(async () => {});
  await q.drain();
  assert.equal(timers(), before);
});
