import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForNativeClose } from './login-flow.js';

test('native close wait returns when the child exits and times out while it stays alive', async () => {
  let polls = 0;
  assert.equal(await waitForNativeClose(async () => { polls++; return { nativeAlive: polls < 2 }; }, 200), true);
  assert.equal(polls, 2);
  assert.equal(await waitForNativeClose(async () => ({ nativeAlive: true, finished: true }), 200), true);
  const started = Date.now();
  assert.equal(await waitForNativeClose(async () => { await new Promise(resolve => setTimeout(resolve, 10)); return { nativeAlive: true }; }, 50), false);
  assert.ok(Date.now() - started >= 40);
});
