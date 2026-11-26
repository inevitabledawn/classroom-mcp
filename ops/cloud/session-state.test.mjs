import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { mkdtemp, mkdir, writeFile, readFile, access, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { makeBundle, validateBundle, readBundle, maxSessionBytes } from './session-state.mjs';
import { activate, rollback } from './receive-session.mjs';

const accountId = 'a'.repeat(64);
const cookie = { name: 'synthetic-transfer', value: 'test-only', domain: '.google.com', path: '/',
  expires: Math.floor(Date.now() / 1000) + 3600, secure: true, httpOnly: true, sameSite: 'Lax' };

test('bundle scope, freshness, size and untrusted fields fail closed', async () => {
  const bundle = makeBundle([cookie, { ...cookie, domain: 'evilgoogle.com' }, { ...cookie, secure: false }], accountId);
  assert.equal(bundle.cookies.length, 1);
  assert.deepEqual(await readBundle(Readable.from([JSON.stringify(bundle)])), bundle);
  for (const domain of ['google.com.evil.test', '..google.com', 'evilgoogle.com', 'localhost']) {
    assert.throws(() => validateBundle({ ...bundle, cookies: [{ ...cookie, domain }] }));
  }
  assert.throws(() => validateBundle({ ...bundle, createdAt: Date.now() - 600_001 }));
  assert.throws(() => validateBundle({ ...bundle, createdAt: Date.now() + 120_000 }));
  assert.throws(() => validateBundle({ ...bundle, cookies: [{ ...cookie, extra: 'not-allowed' }] }));
  assert.throws(() => validateBundle({ ...bundle, cookies: [{ ...cookie, partitionKey: 'https://evil.test' }] }));
  await assert.rejects(readBundle(Readable.from([Buffer.alloc(maxSessionBytes + 1)])), /too_large/);
});

async function fixture(hadBinding = true, hadProfile = true) {
  const root = await mkdtemp(join(tmpdir(), 'classroom-transfer-test-'));
  const pending = join(root, 'session-transfer-pending');
  await mkdir(join(pending, 'candidate', 'profile'), { recursive: true, mode: 0o700 });
  await writeFile(join(pending, 'candidate', 'profile', 'sentinel'), 'new');
  if (hadProfile) {
    await mkdir(join(root, 'profile'));
    await writeFile(join(root, 'profile', 'sentinel'), 'old');
  }
  if (hadBinding) await writeFile(join(root, 'account.sha256'), accountId, { mode: 0o600 });
  await writeFile(join(pending, 'transaction.json'), JSON.stringify({ accountId, hadBinding }));
  return { root, pending };
}

for (const hadBinding of [true, false]) {
  test(`activation and rollback preserve original profile and binding (${hadBinding})`, async () => {
    const { root, pending } = await fixture(hadBinding);
    try {
      await activate(root, accountId);
      assert.equal(await readFile(join(root, 'profile', 'sentinel'), 'utf8'), 'new');
      assert.equal(await readFile(join(pending, 'previous-profile', 'sentinel'), 'utf8'), 'old');
      await rollback(root);
      assert.equal(await readFile(join(root, 'profile', 'sentinel'), 'utf8'), 'old');
      if (hadBinding) assert.equal(await readFile(join(root, 'account.sha256'), 'utf8'), accountId);
      else await assert.rejects(access(join(root, 'account.sha256')));
      await rollback(root);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
}

test('rollback handles interrupted rename and rejected candidate without altering old profile', async () => {
  for (const interrupted of [false, true]) {
    const { root, pending } = await fixture();
    try {
      if (interrupted) {
        await writeFile(join(pending, 'activating'), '');
        await rename(join(root, 'profile'), join(pending, 'previous-profile'));
      }
      await rollback(root);
      assert.equal(await readFile(join(root, 'profile', 'sentinel'), 'utf8'), 'old');
    } finally { await rm(root, { recursive: true, force: true }); }
  }
});

test('first-time installation can roll back to no profile or account binding', async () => {
  const { root } = await fixture(false, false);
  try {
    await activate(root, accountId);
    await rollback(root);
    await assert.rejects(access(join(root, 'profile')));
    await assert.rejects(access(join(root, 'account.sha256')));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('account mismatch fails before changing the active profile', async () => {
  const { root } = await fixture();
  try {
    await assert.rejects(activate(root, 'b'.repeat(64)), /account_mismatch/);
    assert.equal(await readFile(join(root, 'profile', 'sentinel'), 'utf8'), 'old');
    assert.equal(await readFile(join(root, 'account.sha256'), 'utf8'), accountId);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('real browser persists transferred synthetic HTTPS cookies across profile restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-cookie-test-'));
  const options = process.platform === 'darwin' ? { channel: 'chrome' } : { executablePath: '/usr/bin/chromium', chromiumSandbox: true };
  let context;
  try {
    context = await chromium.launchPersistentContext(join(root, 'source'), { ...options, headless: true });
    await context.addCookies([cookie]);
    const bundle = makeBundle(await context.cookies(), accountId);
    await context.close();
    context = await chromium.launchPersistentContext(join(root, 'destination'), { ...options, headless: true });
    await context.addCookies(validateBundle(bundle).cookies);
    await context.close();
    context = await chromium.launchPersistentContext(join(root, 'destination'), { ...options, headless: true });
    assert.equal((await context.cookies()).find(value => value.name === cookie.name)?.value, cookie.value);
  } finally { await context?.close(); await rm(root, { recursive: true, force: true }); }
});
