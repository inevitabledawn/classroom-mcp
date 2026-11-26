import { chromium, type BrowserContext, type Page } from 'playwright';
import { homedir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { profileLock, secureDirectory } from './private.js';

process.umask(0o077);

const stateDir = path.join(homedir(), 'Library', 'Application Support', 'ClassroomLocal');
const profileDir = path.join(stateDir, 'profile');
const classroomUrl = 'https://classroom.google.com/';

async function openContext(headless: boolean): Promise<BrowserContext> {
  return chromium.launchPersistentContext(profileDir, {
    channel: 'chrome',
    headless,
    acceptDownloads: false,
  });
}

async function observe(page: Page): Promise<Record<string, unknown>> {
  await page.goto(classroomUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForTimeout(2500);
  const url = new URL(page.url());
  const readyState = await page.evaluate(() => document.readyState);
  const anchorCount = await page.locator('a').count();
  return {
    status: url.hostname === 'classroom.google.com' ? 'classroom_page_loaded_unverified' :
      url.hostname.endsWith('.google.com') ? 'login_required_or_challenge' : 'unexpected_navigation',
    origin: url.origin,
    readyState,
    anchorCount,
    // shortcut: a loaded page is not proof of a course or assignment, upgrade after observing the live DOM.
  };
}

async function probe(): Promise<void> {
  const context = await openContext(true);
  try {
    const page = context.pages()[0] ?? await context.newPage();
    process.stdout.write(`${JSON.stringify(await observe(page))}\n`);
  } finally {
    await context.close();
  }
}

async function login(): Promise<void> {
  if (!process.stdin.isTTY) throw new Error('interactive_terminal_required');
  const context = await openContext(false);
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(classroomUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    process.stdout.write('Chrome is open in the dedicated Classroom profile. Complete sign-in and MFA, then press Enter here.\n');
    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      await prompt.question('Press Enter after Classroom is visible: ');
    } finally {
      prompt.close();
    }
  } finally {
    await context.close();
  }
  await probe();
}

const command = process.argv[2];
if (command !== 'login' && command !== 'probe') {
  process.stderr.write('Usage: feasibility.js login|probe\n');
  process.exitCode = 2;
} else {
  await secureDirectory(profileDir);
  const unlock = await profileLock(stateDir);
  try {
    await (command === 'login' ? login() : probe());
  } catch (error) {
    const code = error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'browser_unavailable';
    process.stderr.write(`${JSON.stringify({ status: code })}\n`);
    process.exitCode = 1;
  } finally {
    await unlock();
  }
}
