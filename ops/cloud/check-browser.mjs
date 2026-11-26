import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { BrowserAdapter } from '../../dist/browser.js';
import { configFromEnv } from '../../dist/private.js';

process.umask(0o077);
const stage = process.argv[2];
assert.ok(['prepare', 'verify'].includes(stage));
const config = configFromEnv();
config.stateDir += '/persistence-self-check';
await mkdir(config.stateDir, { recursive: true, mode: 0o700 });
const adapter = new BrowserAdapter(config);
try {
  // Use the production launch path with synthetic data, never a Google session.
  const context = await adapter.open(true);
  const page = await context.newPage();
  await page.route('https://session-check.invalid/**', route => route.fulfill({ body: '<title>Session check</title>' }));
  await page.goto('https://session-check.invalid/');
  if (stage === 'prepare') {
    await context.addCookies([{ name: 'persistence-check', value: 'synthetic-test-only', domain: 'session-check.invalid', path: '/', secure: true, httpOnly: true, sameSite: 'Strict', expires: Math.floor(Date.now() / 1000) + 86400 }]);
    await page.evaluate(() => localStorage.setItem('persistence-check', 'synthetic-test-only'));
  } else {
    assert.equal((await context.cookies('https://session-check.invalid/')).find(c => c.name === 'persistence-check')?.value, 'synthetic-test-only');
    assert.equal(await page.evaluate(() => localStorage.getItem('persistence-check')), 'synthetic-test-only');
  }
  await page.goto('chrome://sandbox');
  const sandbox = await page.locator('body').innerText();
  assert.match(sandbox, /PID namespaces\s+Yes/);
  assert.match(sandbox, /Network namespaces\s+Yes/);
  assert.match(sandbox, /Seccomp-BPF sandbox\s+Yes/);
  console.log(JSON.stringify({ stage, persisted: stage === 'verify', namespaceSandbox: true, seccompSandbox: true }));
} finally { await adapter.close(); }
