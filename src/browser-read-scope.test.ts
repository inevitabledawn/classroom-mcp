import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext } from 'playwright';
import { BrowserAdapter, accountFingerprint } from './browser.js';
import { SerialQueue } from './queue.js';

test('read jobs reuse only their home navigation and still verify current account', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const root = await mkdtemp(join(tmpdir(), 'classroom-read-scope-'));
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    let navigations = 0;
    const label = 'Google Account: student@example.test';
    await writeFile(join(root, 'account.sha256'), accountFingerprint([label])!, { mode: 0o600 });
    await page.route('https://classroom.google.com/**', route => {
      navigations++;
      return route.fulfill({ contentType: 'text/html', body: `<a href="https://accounts.google.com/" aria-label="${label}">Account</a><a role="menuitem" href="/c/course">Course</a>` });
    });
    const adapter = new BrowserAdapter({ stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 4, queueWaitMs: 10000 });
    Object.defineProperty(adapter, 'open', { value: async () => context });
    const queue = new SerialQueue(4, 10000);
    await queue.runRead(async () => {
      assert.equal((await adapter.session()).state, 'authenticated');
      assert.equal((await adapter.courses()).items.length, 1);
      assert.equal(navigations, 1);
      await page.locator('a[aria-label]').evaluate(a => a.setAttribute('aria-label', 'Google Account: other@example.test'));
      assert.equal((await adapter.session()).reason, 'account_mismatch');
    });
    await queue.runRead(async () => {
      assert.equal((await adapter.session()).state, 'authenticated');
      assert.equal(navigations, 2);
      await page.goto('https://classroom.google.com/c/course');
      await adapter.session();
      assert.equal(navigations, 4);
    });
    await queue.run(async () => { await adapter.session(); await adapter.session(); });
    assert.equal(navigations, 6, 'mutations never reuse navigation proof');
    await adapter.session(); await adapter.session();
    assert.equal(navigations, 8, 'unscoped callers always refresh');
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('dedicated persistent profile retains synthetic cookies and storage across adapter restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-profile-restart-'));
  const config = { stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 4, queueWaitMs: 10000 };
  let adapter = new BrowserAdapter(config);
  const openContext = (value: BrowserAdapter) => (value as unknown as { open(headless: boolean): Promise<BrowserContext> }).open(true);
  try {
    let context = await openContext(adapter);
    await context.addCookies([{ name: 'synthetic_session', value: 'test-only', url: 'https://classroom.google.com/', expires: Math.floor(Date.now() / 1000) + 3600, secure: true, httpOnly: true }]);
    let page = context.pages()[0] ?? await context.newPage();
    await page.route('https://classroom.google.com/**', route => route.fulfill({ body: '<html>fixture</html>', contentType: 'text/html' }));
    await page.goto('https://classroom.google.com/');
    await page.evaluate(() => localStorage.setItem('synthetic-state', 'retained'));
    await adapter.close();
    adapter = new BrowserAdapter(config);
    context = await openContext(adapter);
    assert.equal((await context.cookies('https://classroom.google.com/')).find(c => c.name === 'synthetic_session')?.value, 'test-only');
    page = context.pages()[0] ?? await context.newPage();
    await page.route('https://classroom.google.com/**', route => route.fulfill({ body: '<html>fixture</html>', contentType: 'text/html' }));
    await page.goto('https://classroom.google.com/');
    assert.equal(await page.evaluate(() => localStorage.getItem('synthetic-state')), 'retained');
  } finally { await adapter.close(); await rm(root, { recursive: true, force: true }); }
});

test('browser mode switch retains session cookies without extending their lifetime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-mode-switch-'));
  const adapter = new BrowserAdapter({ stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 10000 });
  const internal = adapter as unknown as { open(headless: boolean): Promise<BrowserContext>; headed: boolean };
  try {
    const before = await internal.open(true);
    await before.addCookies([{ name: 'session_only', value: 'test-only', domain: 'classroom.google.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
    // Exercise the mode-switch branch without opening a visible test window.
    internal.headed = true;
    const after = await internal.open(true);
    assert.notEqual(after, before);
    const cookie = (await after.cookies('https://classroom.google.com/')).find(c => c.name === 'session_only');
    assert.equal(cookie?.value, 'test-only');
    assert.equal(cookie?.expires, -1);
    assert.equal(cookie?.httpOnly, true);
  } finally { await adapter.close(); await rm(root, { recursive: true, force: true }); }
});
