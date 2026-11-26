import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { BrowserAdapter, accountFingerprint } from './browser.js';
import { driveDownload } from './drive-download.js';

const config = (root: string, overrides: Record<string, unknown> = {}) => ({
  stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1000, role: 'teacher' as const, ...overrides,
});

test('unverified sessions report authentication state instead of an unsupported feature', async () => {
  const adapter = new BrowserAdapter(config('/unused'));
  for (const [state, reason, code] of [
    ['unknown', 'navigation_unverified', 'session_unverified'],
    ['unknown', 'account_mismatch', 'account_mismatch'],
    ['login_required', 'google_sign_in_page', 'login_required'],
  ]) {
    Object.defineProperty(adapter, 'inspect', { configurable: true, value: async () => ({ state, reason }) });
    await assert.rejects(adapter.courses(), { code });
  }
});

test('Drive sign-in redirects are distinguished from access denial', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-drive-auth-'));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext();
    await context.route('https://drive.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<script>location.replace("https://accounts.google.com/ServiceLogin")</script>' }));
    await context.route('https://accounts.google.com/**', route => route.fulfill({ body: '<h1>Sign in</h1>' }));
    const adapter = new BrowserAdapter(config(root));
    Object.defineProperty(adapter, 'open', { value: async () => context });
    Object.defineProperty(adapter, 'assignment', { value: async () => ({ teacherAttachments: [{ id: 'file', sourceUrl: 'https://drive.google.com/file/d/file/view', availableDownloadFormats: ['original'] }] }) });
    await assert.rejects(adapter.download({ courseId: 'course', assignmentId: 'assignment' }, 'file', 'original'), { code: 'drive_login_required' });
    assert.equal(context.pages().length, 0, 'failed download closes its viewer');
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('download and preparation metadata wait for every selected teacher attachment after the heading loads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-delayed-attachment-'));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const { writeFile } = await import('node:fs/promises');
    const { accountFingerprint } = await import('./browser.js');
    await writeFile(join(root, 'account.sha256'), accountFingerprint(['Google Account: student@example.test'])!);
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route('https://classroom.google.com/**', route => route.fulfill({ contentType: 'text/html', body: `
      <a href="https://accounts.google.com/" aria-label="Google Account: student@example.test"></a>
      <main role="main"><h1 class="fOvfyc">Lesson</h1><div class="D7N6he" data-parent-id="teacher"></div></main>
      <script>
      setTimeout(() => document.querySelector('.D7N6he').innerHTML = '<div class="t2wIBc" data-attachment-id="pdf"><a href="https://drive.google.com/file/d/pdf/view">lesson.pdf</a></div>', 200);
      setTimeout(() => document.querySelector('.D7N6he').insertAdjacentHTML('beforeend', '<div class="t2wIBc" data-attachment-id="second"><a href="https://drive.google.com/file/d/second/view">second.pdf</a></div>'), 500);
      </script>` }));
    const adapter = new BrowserAdapter(config(root));
    Object.defineProperty(adapter, 'readyPage', { value: async () => page });
    const result = await adapter.assignment({ courseId: 'course', assignmentId: 'assignment' }, true, 'pdf');
    assert.equal(result.teacherAttachments[0]?.id, 'pdf');
    assert.equal(result.capabilities.download.supported, true);
    const prepared = await adapter.assignment({ courseId: 'course', assignmentId: 'assignment' }, true, ['pdf', 'second']);
    assert.deepEqual(prepared.teacherAttachments.map(file => file.id), ['pdf', 'second']);
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('Drive redirects cannot reach an external navigation before rejection', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const mode of ['script', 'http']) {
      const context = await browser.newContext();
      let externalRequests = 0;
      await context.route('https://evil.test/**', async route => { externalRequests++; await route.fulfill({ body: 'Must not be read' }); });
      await context.route('https://drive.google.com/**', route => mode === 'script'
        ? route.fulfill({ contentType: 'text/html', body: '<script>location.href="https://evil.test/private"</script>' })
        : route.fulfill({ status: 302, headers: { location: 'https://evil.test/private' } }));
      const page = await context.newPage();
      await assert.rejects(driveDownload(page, 'https://drive.google.com/file/d/source/view', async () => {}), { code: 'access_denied' });
      assert.equal(externalRequests, 0, mode);
      await context.close();
    }
  } finally { await browser.close(); }
});

test('browser launch enables sandbox across platforms without disabling sandbox flags', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-sandbox-auth-'));
  const origDescriptor = Object.getOwnPropertyDescriptor(chromium, 'launchPersistentContext')
    ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(chromium), 'launchPersistentContext');
  try {
    for (const headless of [false, true]) {
      let capturedOptions: Record<string, unknown> | undefined;
      const spy = async (dir: string, options?: Parameters<typeof chromium.launchPersistentContext>[1]) => {
        capturedOptions = options as Record<string, unknown>;
        return {
          pages: () => [],
          newPage: async () => ({ goto: async () => {}, url: () => 'https://classroom.google.com/' }),
          close: async () => {},
          cookies: async () => [],
          on: () => {},
        } as unknown as import('playwright').BrowserContext;
      };
      Object.defineProperty(chromium, 'launchPersistentContext', { configurable: true, value: spy });
      const adapter = new BrowserAdapter(config(root));
      try {
        await Object.getOwnPropertyDescriptor(BrowserAdapter.prototype, 'open')?.value.call(adapter, headless);
        assert.equal(capturedOptions?.chromiumSandbox, true, `chromiumSandbox must be true for headless=${headless}`);
        if (Array.isArray(capturedOptions?.args)) {
          assert.equal(capturedOptions.args.includes('--no-sandbox'), false, `must not pass --no-sandbox for headless=${headless}`);
        }
      } finally {
        await adapter.close();
      }
    }
  } finally {
    if (origDescriptor) {
      Object.defineProperty(chromium, 'launchPersistentContext', origDescriptor);
    } else {
      delete (chromium as any).launchPersistentContext;
    }
    await rm(root, { recursive: true, force: true });
  }
});

test('browser launch scopes keychain ignoreDefaultArgs to teacher on macOS', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-sandbox-scope-'));
  const origDescriptor = Object.getOwnPropertyDescriptor(chromium, 'launchPersistentContext')
    ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(chromium), 'launchPersistentContext');
  try {
    let capturedTeacherOptions: Record<string, unknown> | undefined;
    let capturedStudentOptions: Record<string, unknown> | undefined;
    const fakeContext = {
      pages: () => [],
      newPage: async () => ({ goto: async () => {}, url: () => 'https://classroom.google.com/' }),
      close: async () => {},
      cookies: async () => [],
      on: () => {},
    } as unknown as import('playwright').BrowserContext;

    Object.defineProperty(chromium, 'launchPersistentContext', {
      configurable: true,
      value: async (dir: string, options?: Record<string, unknown>) => {
        capturedTeacherOptions = options;
        return fakeContext;
      },
    });
    const teacherAdapter = new BrowserAdapter(config(root, { role: 'teacher' }));
    try {
      await Object.getOwnPropertyDescriptor(BrowserAdapter.prototype, 'open')?.value.call(teacherAdapter, true);
      if (process.platform === 'darwin') {
        assert.deepEqual(capturedTeacherOptions?.ignoreDefaultArgs, ['--use-mock-keychain', '--password-store=basic']);
      } else {
        assert.equal(capturedTeacherOptions?.ignoreDefaultArgs, undefined);
      }
    } finally {
      await teacherAdapter.close();
    }

    Object.defineProperty(chromium, 'launchPersistentContext', {
      configurable: true,
      value: async (dir: string, options?: Record<string, unknown>) => {
        capturedStudentOptions = options;
        return fakeContext;
      },
    });
    const studentAdapter = new BrowserAdapter(config(root, { role: 'student' }));
    try {
      await Object.getOwnPropertyDescriptor(BrowserAdapter.prototype, 'open')?.value.call(studentAdapter, true);
      assert.equal(capturedStudentOptions?.ignoreDefaultArgs, undefined);
    } finally {
      await studentAdapter.close();
    }
  } finally {
    if (origDescriptor) Object.defineProperty(chromium, 'launchPersistentContext', origDescriptor);
    else delete (chromium as any).launchPersistentContext;
    await rm(root, { recursive: true, force: true });
  }
});

test('native login lifecycle blocks concurrent open, terminates child on close, and releases locks', { skip: process.platform !== 'darwin' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-native-auth-'));
  const mockScript = join(root, 'mock-chrome.sh');
  await writeFile(mockScript, '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
  const oldPath = process.env.CLASSROOM_CHROME_PATH;
  process.env.CLASSROOM_CHROME_PATH = mockScript;
  try {
    const adapter = new BrowserAdapter(config(root, { role: 'teacher' }));
    try {
      const session = await adapter.login();
      assert.equal(session.state, 'login_required');
      assert.equal(adapter.browserStatus(), 'manual_login');
      assert.deepEqual(adapter.loginState(), { nativeAlive: true, finished: false });
      assert.equal((await adapter.login()).state, 'login_required', 'rerunning login must attach to the existing window');

      // Verify lock exists
      await assert.doesNotReject(lstat(join(root, 'profile.lock')));

      // Verify concurrent open rejects
      await assert.rejects(
        Object.getOwnPropertyDescriptor(BrowserAdapter.prototype, 'open')?.value.call(adapter, true),
        { code: 'browser_unavailable' },
      );

      // Close terminates child and releases lock
      await adapter.close();
      assert.equal(adapter.browserStatus(), 'not_started');
      assert.deepEqual(adapter.loginState(), { nativeAlive: false, finished: false });
      await assert.rejects(lstat(join(root, 'profile.lock')), { code: 'ENOENT' });
    } finally {
      await adapter.close();
    }
  } finally {
    if (oldPath !== undefined) process.env.CLASSROOM_CHROME_PATH = oldPath;
    else delete process.env.CLASSROOM_CHROME_PATH;
    await rm(root, { recursive: true, force: true });
  }
});

test('complete login preserves existing-account mismatch without overwriting account.sha256', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-mismatch-auth-'));
  const originalFingerprint = accountFingerprint(['Google Account: original-teacher@example.test'])!;
  const differentFingerprint = accountFingerprint(['Google Account: different-teacher@example.test'])!;
  await writeFile(join(root, 'account.sha256'), originalFingerprint, { mode: 0o600 });

  const origDescriptor = Object.getOwnPropertyDescriptor(chromium, 'launchPersistentContext')
    ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(chromium), 'launchPersistentContext');
  try {
    const fakePage = {
      goto: async () => {},
      url: () => 'https://classroom.google.com/',
      locator: () => ({ first: () => ({ waitFor: async () => {} }) }),
      evaluate: async () => ['Google Account: different-teacher@example.test'],
      close: async () => {},
    };
    const fakeContext = {
      pages: () => [fakePage],
      newPage: async () => fakePage,
      close: async () => {},
      cookies: async () => [],
      on: () => {},
    } as unknown as import('playwright').BrowserContext;

    Object.defineProperty(chromium, 'launchPersistentContext', {
      configurable: true,
      value: async () => fakeContext,
    });

    const adapter = new BrowserAdapter(config(root, { role: 'teacher' }));
    try {
      const result = await adapter.completeLogin();
      assert.equal(result.state, 'unknown');
      assert.equal(result.reason, 'account_mismatch');
      assert.equal(result.accountBound, false);

      // Verify file was NOT overwritten
      const persisted = await readFile(join(root, 'account.sha256'), 'utf8');
      assert.equal(persisted, originalFingerprint);
      assert.notEqual(persisted, differentFingerprint);
    } finally {
      await adapter.close();
    }
  } finally {
    if (origDescriptor) Object.defineProperty(chromium, 'launchPersistentContext', origDescriptor);
    else delete (chromium as any).launchPersistentContext;
    await rm(root, { recursive: true, force: true });
  }
});

test('native login fails with chrome_not_installed when binary is missing and releases lock', { skip: process.platform !== 'darwin' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-missing-chrome-'));
  const oldPath = process.env.CLASSROOM_CHROME_PATH;
  process.env.CLASSROOM_CHROME_PATH = join(root, 'nonexistent-chrome-binary');
  try {
    const adapter = new BrowserAdapter(config(root, { role: 'teacher' }));
    try {
      await assert.rejects(adapter.login(), { code: 'chrome_not_installed' });
      // Lock must be released
      await assert.rejects(lstat(join(root, 'profile.lock')), { code: 'ENOENT' });
    } finally {
      await adapter.close();
    }
  } finally {
    if (oldPath !== undefined) process.env.CLASSROOM_CHROME_PATH = oldPath;
    else delete process.env.CLASSROOM_CHROME_PATH;
    await rm(root, { recursive: true, force: true });
  }
});

test('native login uncooperative exit fails closed with native_process_exit_timeout without releasing lock', { skip: process.platform !== 'darwin' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-uncooperative-chrome-'));
  const scriptPath = join(root, 'mock-uncooperative-chrome.sh');
  const pidFile = join(root, 'mock.pid');
  await writeFile(scriptPath, `#!/bin/sh
trap '' TERM
echo $$ > "${pidFile}"
while true; do
  sleep 0.1
done
`, { mode: 0o755 });

  const oldPath = process.env.CLASSROOM_CHROME_PATH;
  process.env.CLASSROOM_CHROME_PATH = scriptPath;
  let mockPid: number | undefined;

  try {
    const adapter = new BrowserAdapter(config(root, { role: 'teacher' }));
    try {
      await adapter.login();
      for (let i = 0; i < 50; i++) {
        try {
          const content = await readFile(pidFile, 'utf8');
          mockPid = parseInt(content.trim(), 10);
          if (mockPid) break;
        } catch {
          await new Promise(r => setTimeout(r, 50));
        }
      }
      assert.ok(mockPid, 'mock pid should be recorded');

      await assert.rejects(adapter.completeLogin(), { code: 'native_process_exit_timeout' });

      const lockStat = await lstat(join(root, 'profile.lock'));
      assert.ok(lockStat.isFile(), 'profile.lock must remain held');
    } finally {
      if (mockPid) {
        try { process.kill(mockPid, 'SIGKILL'); } catch {}
      }
      await new Promise(r => setTimeout(r, 100));
      await adapter.close().catch(() => {});
    }
  } finally {
    if (oldPath !== undefined) process.env.CLASSROOM_CHROME_PATH = oldPath;
    else delete process.env.CLASSROOM_CHROME_PATH;
    await rm(root, { recursive: true, force: true });
  }
});

test('native login spawn error fails synchronously with native_spawn_failed and releases lock', { skip: process.platform !== 'darwin' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-spawn-error-'));
  const nonExecBinary = join(root, 'non-exec-binary');
  await writeFile(nonExecBinary, '#!/bin/sh\nexit 0\n', { mode: 0o644 });

  const oldPath = process.env.CLASSROOM_CHROME_PATH;
  process.env.CLASSROOM_CHROME_PATH = nonExecBinary;

  try {
    const adapter = new BrowserAdapter(config(root, { role: 'teacher' }));
    try {
      await assert.rejects(adapter.login(), { code: 'native_spawn_failed' });
      await assert.rejects(lstat(join(root, 'profile.lock')), { code: 'ENOENT' });
    } finally {
      await adapter.close();
    }
  } finally {
    if (oldPath !== undefined) process.env.CLASSROOM_CHROME_PATH = oldPath;
    else delete process.env.CLASSROOM_CHROME_PATH;
    await rm(root, { recursive: true, force: true });
  }
});

test('close awaits native process exit before releasing profile lock', { skip: process.platform !== 'darwin' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-close-exit-'));
  const scriptPath = join(root, 'mock-delayed-exit-chrome.sh');
  const readyFile = join(root, 'ready');
  await writeFile(scriptPath, `#!/bin/sh
trap 'sleep 0.4; exit 0' TERM
touch "${readyFile}"
while true; do
  sleep 1 &
  wait $!
done
`, { mode: 0o755 });

  const oldPath = process.env.CLASSROOM_CHROME_PATH;
  process.env.CLASSROOM_CHROME_PATH = scriptPath;

  try {
    const adapter = new BrowserAdapter(config(root, { role: 'teacher' }));
    await adapter.login();

    for (let i = 0; i < 50; i++) {
      try {
        await lstat(readyFile);
        break;
      } catch {
        await new Promise(r => setTimeout(r, 20));
      }
    }

    const lockStat = await lstat(join(root, 'profile.lock'));
    assert.ok(lockStat.isFile(), 'profile.lock held after login');

    const closePromise = adapter.close();
    await new Promise(r => setTimeout(r, 100));
    const stillLocked = await lstat(join(root, 'profile.lock')).then(() => true).catch(() => false);
    assert.equal(stillLocked, true, 'lock must remain held until native process exits');

    await closePromise;
    await assert.rejects(lstat(join(root, 'profile.lock')), { code: 'ENOENT' });
  } finally {
    if (oldPath !== undefined) process.env.CLASSROOM_CHROME_PATH = oldPath;
    else delete process.env.CLASSROOM_CHROME_PATH;
    await rm(root, { recursive: true, force: true });
  }
});

test('native login finish token is one-time and requires the live owned child', { skip: process.platform !== 'darwin' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-native-finish-'));
  const argsFile = join(root, 'args.txt');
  const mockScript = join(root, 'mock-chrome-args.sh');
  await writeFile(mockScript, `#!/bin/sh\nprintf '%s\\n' "$@" > "${argsFile}"\nsleep 30\n`, { mode: 0o755 });
  const oldPath = process.env.CLASSROOM_CHROME_PATH;
  process.env.CLASSROOM_CHROME_PATH = mockScript;
  try {
    const adapter = new BrowserAdapter(config(root, { role: 'teacher' }));
    try {
      await adapter.login();
      let args = '';
      for (let n = 0; n < 100 && !args; n++) {
        try { args = await readFile(argsFile, 'utf8'); } catch { await new Promise(resolve => setTimeout(resolve, 20)); }
      }
      const token = args.match(/\/session\/login\/finish#([a-f0-9]{64})/)?.[1];
      assert.ok(token, 'finish URL with one-time fragment token must be passed to the dedicated Chrome');
      assert.equal(adapter.finishLogin('0'.repeat(64)), false);
      (adapter as unknown as { finishTokenAt: number }).finishTokenAt = Date.now() - 16 * 60 * 1000;
      assert.equal(adapter.finishLogin(token), false, 'expired token must fail');
      await adapter.login();
      assert.equal(adapter.finishLogin(token), true, 'reattaching to the live window refreshes the token window');
      assert.deepEqual(adapter.loginState(), { nativeAlive: true, finished: true });
      assert.equal(adapter.finishLogin(token), false, 'finish token must be one-time');
    } finally { await adapter.close(); }
  } finally {
    if (oldPath !== undefined) process.env.CLASSROOM_CHROME_PATH = oldPath;
    else delete process.env.CLASSROOM_CHROME_PATH;
    await rm(root, { recursive: true, force: true });
  }
});
