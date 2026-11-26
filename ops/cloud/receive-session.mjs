import { mkdir, readFile, writeFile, rename, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { BrowserAdapter } from '../../dist/browser.js';
import { LocalClient } from '../../dist/api-client.js';
import { configFromEnv, daemonLock, profileLock, secureDirectory } from '../../dist/private.js';
import { readBundle } from './session-state.mjs';

async function exists(path) {
  try { await lstat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function binding(path) {
  if (!await exists(path)) return null;
  const info = await lstat(path);
  if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077)) throw new Error('unsafe_account_binding');
  const value = await readFile(path, 'utf8');
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('invalid_account_binding');
  return value;
}

export async function rollback(stateDir) {
  const pending = join(stateDir, 'session-transfer-pending');
  if (!await exists(pending)) return;
  const metadata = JSON.parse(await readFile(join(pending, 'transaction.json'), 'utf8'));
  const profile = join(stateDir, 'profile');
  const previous = join(pending, 'previous-profile');
  if (await exists(join(pending, 'activating'))) {
    if (!await exists(join(pending, 'candidate', 'profile')) && await exists(profile)) {
      await rename(profile, join(pending, 'rejected-profile'));
    }
    if (await exists(previous)) await rename(previous, profile);
    const accountPath = join(stateDir, 'account.sha256');
    if (!metadata.hadBinding && await binding(accountPath) === metadata.accountId) await unlink(accountPath);
  }
  // Keep failed candidates private for explicit recovery; never delete an existing profile.
  await rename(pending, join(stateDir, `session-transfer-rejected-${randomUUID()}`));
}

export async function activate(stateDir, accountId) {
  const pending = join(stateDir, 'session-transfer-pending');
  const profile = join(stateDir, 'profile');
  const existing = await binding(join(stateDir, 'account.sha256'));
  if (existing && existing !== accountId) throw new Error('account_mismatch');
  await writeFile(join(pending, 'activating'), '', { flag: 'wx', mode: 0o600 });
  if (await exists(profile)) await rename(profile, join(pending, 'previous-profile'));
  await rename(join(pending, 'candidate', 'profile'), profile);
  const accountPath = join(stateDir, 'account.sha256');
  if (!await binding(accountPath)) await writeFile(accountPath, accountId, { flag: 'wx', mode: 0o600 });
}

async function receive(config) {
  const bundle = await readBundle(process.stdin);
  const account = await binding(join(config.stateDir, 'account.sha256'));
  if (account && account !== bundle.accountId) throw new Error('account_mismatch');
  const pending = join(config.stateDir, 'session-transfer-pending');
  await mkdir(pending, { mode: 0o700 });
  await writeFile(join(pending, 'transaction.json'), JSON.stringify({ accountId: bundle.accountId, hadBinding: account !== null }), { flag: 'wx', mode: 0o600 });
  const candidate = { ...config, stateDir: join(pending, 'candidate') };
  await secureDirectory(candidate.stateDir);
  const context = await chromium.launchPersistentContext(join(candidate.stateDir, 'profile'), {
    executablePath: '/usr/bin/chromium', chromiumSandbox: true, headless: true, acceptDownloads: false,
  });
  try { await context.addCookies(bundle.cookies); } finally { await context.close(); }
  const adapter = new BrowserAdapter(candidate);
  try {
    const session = await adapter.completeLogin();
    if (session.state !== 'authenticated' || session.accountId !== bundle.accountId) throw new Error('transferred_session_rejected');
    await adapter.courses();
  } finally { await adapter.close(); }
  await activate(config.stateDir, bundle.accountId);
  console.log('Candidate account and Classroom read verified; profile activated.');
}

async function main() {
  const config = configFromEnv();
  const mode = process.argv[2];
  if (mode === 'finish') {
    await rename(join(config.stateDir, 'session-transfer-pending'), join(config.stateDir, `session-transfer-backup-${randomUUID()}`));
    return;
  }
  if (mode === 'verify') {
    const client = new LocalClient(config);
    const expected = await binding(join(config.stateDir, 'account.sha256'));
    const session = await client.request('GET', '/session');
    if (!expected || session.state !== 'authenticated' || session.accountId !== expected || !session.accountBound) throw new Error('live_session_unverified');
    const courses = await client.request('GET', '/courses?refresh=true');
    if (!Array.isArray(courses.items)) throw new Error('live_courses_unverified');
    console.log(`Live worker authenticated; courses read: ${courses.items.length}.`);
    return;
  }
  if (!['receive', 'rollback'].includes(mode)) throw new Error('invalid_mode');
  const unlockDaemon = await daemonLock(config.stateDir);
  let unlockProfile;
  try {
    unlockProfile = await profileLock(config.stateDir);
    if (mode === 'receive') await receive(config); else await rollback(config.stateDir);
  } finally { try { await unlockProfile?.(); } finally { await unlockDaemon(); } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  main().catch(error => {
    console.error(error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'session_transfer_failed');
    process.exitCode = 1;
  });
}
