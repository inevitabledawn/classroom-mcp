import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { chromium } from 'playwright';
import { accountFingerprint } from '../../dist/browser.js';
import { configFromEnv, profileLock, secureDirectory } from '../../dist/private.js';
import { makeBundle } from './session-state.mjs';

if (process.env.CLASSROOM_ENABLE_CLOUD !== '1') throw new Error('cloud_paused_use_local_login');

function sshTarget() {
  const project = process.env.CLASSROOM_CLOUD_PROJECT;
  const zone = process.env.CLASSROOM_CLOUD_ZONE;
  const vm = process.env.CLASSROOM_CLOUD_VM;
  if (!project || !zone || !vm) throw new Error('cloud_target_not_configured');
  return ['compute', 'ssh', vm, `--project=${project}`, `--zone=${zone}`, '--tunnel-through-iap', '--quiet'];
}
function remote(command, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('gcloud', [...sshTarget(), `--command=${command}`, '--', '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20'],
      { stdio: ['pipe', 'inherit', 'inherit'] });
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('remote_timeout_check_server_before_retry')); }, 600_000);
    child.on('error', () => { clearTimeout(timer); reject(new Error('gcloud_unavailable')); });
    child.on('exit', code => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error('remote_transfer_failed'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function main() {
  if (process.argv[2] === '--help') {
    console.log('Usage: npm run cloud:login -- [TENANT]\nSign in on this Mac, then transfer Google cookies through IAP SSH to the private pilot.\nSet CLASSROOM_CLOUD_PROJECT, CLASSROOM_CLOUD_ZONE and CLASSROOM_CLOUD_VM.\nRequires the reviewed cloud-session scripts installed on the server and operator gcloud access.');
    return;
  }
  const tenant = process.argv[2] ?? 'pilot';
  if (!/^[a-z][a-z0-9]{0,19}$/.test(tenant)) throw new Error('invalid_tenant');
  if (process.argv.length > 3 || process.platform !== 'darwin' || !process.stdin.isTTY) throw new Error('interactive_mac_terminal_required');
  await remote(`sudo -n /opt/classroom/app/ops/cloud/receive-session.sh ${tenant} --check`);
  const stateDir = join(configFromEnv().stateDir, 'cloud-login', tenant);
  await secureDirectory(stateDir);
  const unlock = await profileLock(stateDir);
  let context;
  let bundle;
  try {
    context = await chromium.launchPersistentContext(join(stateDir, 'profile'), { channel: 'chrome', headless: false, acceptDownloads: false });
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://classroom.google.com/', { waitUntil: 'domcontentloaded' });
    console.log('Complete Google sign-in and MFA in the separate Chrome window. Your normal Chrome profile is not used.');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try { await prompt.question('When Classroom is visible, press Enter to transfer the session to the selected worker: '); }
    finally { prompt.close(); }
    await page.goto('https://classroom.google.com/', { waitUntil: 'domcontentloaded' });
    if (new URL(page.url()).hostname !== 'classroom.google.com') throw new Error('local_login_required');
    const selector = 'a[href^="https://accounts.google.com/"][aria-label]';
    await page.locator(selector).first().waitFor({ timeout: 12_000 });
    const accountId = accountFingerprint(await page.locator(selector).evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label') ?? '')));
    if (!accountId) throw new Error('local_account_identity_unavailable');
    bundle = makeBundle(await context.cookies(), accountId);
  } finally { try { await context?.close(); } finally { await unlock(); } }
  console.log('Transferring through IAP SSH; the server will check the account and read courses before accepting it.');
  await remote(`sudo -n /opt/classroom/app/ops/cloud/receive-session.sh ${tenant}`, JSON.stringify(bundle));
}

process.umask(0o077);
main().catch(error => {
  // Browser and validation errors can contain cookies, URLs or account data.
  console.error(error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'cloud_login_failed');
  process.exitCode = 1;
});
