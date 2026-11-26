import { spawn, type ChildProcess } from 'node:child_process';
import { TeacherBrowser } from './teacher-browser.js';
import { driveDownload } from './drive-download.js';
import { googleFileSource, textExtensions, type DownloadFormat } from './attachment-source.js';
import { browserReadScope } from './browser-read-scope.js';
import type { CreateAssignment, ExpectedWork, GradeBody } from './teacher.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { lstat, open, readFile, stat } from 'node:fs/promises';
import { chromium, errors, type BrowserContext, type Frame, type Page } from 'playwright';
import { join } from 'node:path';
import { profileLock, secureDirectory, type Config } from './private.js';
import { turnInBody, type Assignment, type AssignmentReference, type Attachment, type ClassroomAdapter, type Course, type DownloadData, type ListResult, type Operation, type Readback, type Session, type Target } from './contracts.js';
import { ApiFailure } from './service.js';
import { deadlineFromTodo, weekRange, type Upcoming } from './upcoming.js';

const classroomUrl = 'https://classroom.google.com/';
const sourceId = /^[A-Za-z0-9_-]+$/;
const observedAt = () => new Date().toISOString();

export function cardAttachment(card: { id: string | null; name: string | null; url: string | null }, owner: 'teacher' | 'student'): Attachment | null {
  if (!card.id) return null;
  let url: URL | null = null;
  try { url = card.url ? new URL(card.url) : null; } catch {}
  const source = googleFileSource(card.url);
  const driveFile = source?.type === 'binary';
  const nativeType = source?.type;
  const nativeKind = nativeType === 'presentation' ? 'google_slide' : nativeType === 'document' ? 'google_doc' : nativeType === 'spreadsheets' ? 'google_sheet' : undefined;
  const extension = card.name?.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
  const mimeType = ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', heic: 'image/heic', heif: 'image/heif', webp: 'image/webp', gif: 'image/gif', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp', pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' } as Record<string, string>)[extension ?? ''] ?? (textExtensions.has(extension ?? '') ? extension === 'html' || extension === 'htm' ? 'text/html' : 'text/plain' : null);
  const downloadable = driveFile && !!card.name && owner === 'teacher';
  const formats = owner === 'teacher' && nativeKind ? source!.formats : downloadable ? ['original' as const] : [];
  return { id: card.id, name: card.name ?? '', sourceUrl: card.url, owner,
    kind: driveFile ? 'drive_binary' : nativeKind ?? (url ? 'external_link' : 'unknown'), mimeType,
    availableDownloadFormats: formats,
    unavailableReason: !card.name ? 'attachment_name_unavailable' : formats.length ? null : 'download_mechanism_unverified' };
}
export function accountFingerprint(labels: string[]): string | null {
  const emails = [...new Set(labels.filter(label => /Google/i.test(label))
    .flatMap(label => label.match(/[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g) ?? []).map(email => email.toLowerCase()))];
  return emails.length === 1 ? createHash('sha256').update(emails[0]).digest('hex') : null;
}
export function assignmentIdFromLink(href: string, courseId: string): string | null {
  const url = new URL(href);
  const match = url.pathname.match(/^\/c\/([^/]+)\/[am]\/([^/]+)\/details$/);
  return url.hostname === 'classroom.google.com' && match?.[1] === courseId ? match[2] : null;
}
export function deadlineFromDisplay(display: string | null): Assignment['deadline'] {
  const rawDate = display?.match(/Срок сдачи:\s*(.+)$/)?.[1] ?? null;
  return { status: rawDate ? 'known' : /Без срока сдачи|Нет срока сдачи/.test(display ?? '') ? 'none' : 'unavailable',
    rawDate, rawTime: null, timezone: null, instant: null };
}
function assignmentPoints(display: string | null) {
  const text = display?.replace(/\s+/g, ' ').trim() ?? '';
  // shortcut: graded labels use the observed Russian UI; extend for another account locale.
  const graded = text.match(/^(\d+(?:[.,]\d+)?) балл(?:а|ов)? \(максимальная оценка: (\d+(?:[.,]\d+)?)\)$/i);
  const maximum = text.match(/^(\d+(?:[.,]\d+)?)\s*(?:points?|балл(?:а|ов)?)$/i);
  return { grade: graded ? Number(graded[1].replace(',', '.')) : null,
    maxPoints: graded ? Number(graded[2].replace(',', '.')) : maximum ? Number(maximum[1].replace(',', '.')) : null };
}
export const submittedStatus = (status: string | null): boolean => status === 'Сдано' || status === 'Сдано с опозданием';
export function submissionState(status: string | null, notSubmittedControl: boolean, undoControl = false): Assignment['submission']['state'] {
  if (submittedStatus(status) && undoControl && !notSubmittedControl) return 'submitted';
  return notSubmittedControl && !undoControl ? 'not_submitted' : 'unknown';
}
export function uniqueEnabledMarkDone(controls: { name: string; enabled: boolean; visible: boolean }[]): boolean {
  return controls.filter(control => control.name === 'Отметить как выполненное' && control.enabled && control.visible).length === 1;
}
export function uniqueEnabledSubmit(controls: { name: string; enabled: boolean; visible: boolean }[]): boolean {
  return controls.filter(control => control.name === 'Сдать' && control.enabled && control.visible).length === 1;
}
const uniqueEnabledUndo = (controls: { name: string; enabled: boolean; visible: boolean }[]) =>
  controls.filter(control => control.name === 'Отменить отправку' && control.enabled && control.visible).length === 1;
const sameIds = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === a.length && a.every(id => b.includes(id));
function readSubmissionPanel() {
  const visible = (node: Element) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
  const asides = document.querySelectorAll('aside');
  const aside = asides[0];
  const containers = [...(aside?.querySelectorAll('.Hf5Z9.dEODdf.vWmhwe') ?? [])];
  const nodes = [...(aside?.querySelectorAll('.t2wIBc') ?? [])];
  const student = nodes.map(card => {
    const link = card.querySelector<HTMLAnchorElement>('a[href]');
    return { id: card.getAttribute('data-attachment-id'), name: link?.getAttribute('title') ?? link?.textContent?.trim().split('\n')[0] ?? null, url: link?.href ?? null };
  });
  const buttons = [...(aside?.querySelectorAll('button') ?? [])].map(button => ({
    name: button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '',
    enabled: !button.disabled && button.getAttribute('aria-disabled') !== 'true', visible: visible(button),
  }));
  const count = (name: string, includes = false) => buttons.filter(button => button.enabled && button.visible && (includes ? button.name.includes(name) : button.name === name)).length;
  const controls = { add: count('Добавить или создать', true), markDone: count('Отметить как выполненное'), submit: count('Сдать'), undo: count('Отменить отправку') };
  const legacyEmpty = [...(aside?.querySelectorAll('.Jp15We.QUEiXc.B2pRjc') ?? [])].some(node => visible(node) && node.textContent?.trim() === 'Задание не прикреплено');
  // The mark-done action is Classroom's empty-work signal; a hidden legacy template alone proves nothing.
  const emptySignal = legacyEmpty ? 'visible_legacy' as const : controls.add === 1 && controls.markDone === 1 && controls.submit === 0 && controls.undo === 0 ? 'editable_mark_done' as const : 'none' as const;
  const loading = !!aside?.closest('[aria-busy="true"]') || [...(aside?.querySelectorAll('[role="progressbar"], [aria-busy="true"]') ?? [])].some(node => node.getAttribute('aria-busy') === 'true' || visible(node));
  const hiddenCardCount = nodes.filter(node => !visible(node)).length;
  const missingIdCount = student.filter(card => !card.id?.trim()).length;
  const duplicateIdCount = student.length - new Set(student.map(card => card.id)).size;
  const reason = asides.length !== 1 || containers.length !== 1 || (nodes.length > 0 && !visible(containers[0])) ? 'attachment_container_ambiguous' :
    loading ? 'attachment_panel_loading' : hiddenCardCount > 0 ? 'attachment_card_hidden' :
    nodes.some(node => !containers[0].contains(node)) ? 'attachment_container_ambiguous' :
    missingIdCount > 0 ? 'attachment_id_missing' : duplicateIdCount > 0 ? 'attachment_id_duplicate' :
    student.length === 0 && emptySignal === 'none' ? 'empty_state_unrecognized' :
    student.length > 0 && (legacyEmpty || controls.markDone > 0) ? 'attachment_panel_inconsistent' :
    controls.markDone + controls.submit + controls.undo !== 1 || (controls.undo === 0 && controls.add !== 1) ? 'submission_controls_unrecognized' : null;
  return { student, buttons, submissionStatus: aside?.querySelector('.n0c6Ke .u7S8tc')?.textContent?.trim() ?? null,
    diagnostics: { panelCount: asides.length, containerVisible: containers.length === 1 && visible(containers[0]), containerCount: containers.length, visibleCardCount: nodes.length - hiddenCardCount, hiddenCardCount,
      missingIdCount, duplicateIdCount, loading, emptySignal, controls, settled: false, reason } };
}

async function settledSubmissionPanel(page: Page) {
  const deadline = Date.now() + 8_000;
  let previous = '';
  let stableSince = Date.now();
  for (;;) {
    const panel = await page.evaluate(readSubmissionPanel);
    const signature = JSON.stringify(panel);
    if (signature !== previous) { previous = signature; stableSince = Date.now(); }
    if (!panel.diagnostics.reason && Date.now() - stableSince >= 300) {
      panel.diagnostics.settled = true;
      return panel;
    }
    if (Date.now() >= deadline) {
      panel.diagnostics.reason ??= 'attachment_panel_not_settled';
      return panel;
    }
    await page.waitForTimeout(100);
  }
}
export async function waitForAttachedCard(page: Page, driveFileId: string, name: string): Promise<void> {
  await page.waitForFunction(({ driveFileId, name }) => [...(document.querySelector('aside')?.querySelectorAll('.t2wIBc[data-attachment-id]') ?? [])]
    .some(card => { const link = card.querySelector<HTMLAnchorElement>('a[href]'); return link?.href.includes(`/file/d/${driveFileId}/view`) && (link.getAttribute('title') ?? link.textContent?.trim().split('\n')[0]) === name; }),
  { driveFileId, name }, { timeout: 45_000 });
}
export async function addSelectedDriveFile(page: Page, picker: Frame, driveFileId: string, name: string, beforeAdd: () => Promise<void>, afterAdd: () => Promise<void>): Promise<void> {
  const confirm = picker.getByRole('button', { name: 'Добавить 1 объект', exact: true });
  await confirm.waitFor({ state: 'visible', timeout: 10_000 });
  if (await confirm.count() !== 1 || !await confirm.isEnabled()) throw new ApiFailure('state_conflict');
  await beforeAdd();
  await confirm.click();
  await afterAdd();
  await waitForAttachedCard(page, driveFileId, name);
}
export function turnInDialogMatches(observed: { title: string | null; summary: string | null; ids: (string | null)[]; names: (string | null)[] }, assignmentTitle: string, expectedIds: string[]): boolean {
  const count = Number(observed.summary?.match(/^(\d+) прикрепл/)?.[1] ?? NaN);
  return observed.title === 'Сдать задание?' && !!observed.summary?.endsWith(`для задания "${assignmentTitle}".`) && count === expectedIds.length &&
    observed.ids.every((id): id is string => !!id) && sameIds(observed.ids as string[], expectedIds) && observed.names.every(name => !!name);
}
export function uploadReadback(operation: Operation, current: Assignment, downloadedSha256?: string): Readback {
  if (!operation.beforeAttachmentIds || !['file_selected', 'classroom_add_clicked'].includes(operation.uploadPhase ?? '')) return { verdict: 'unknown', evidence: 'upload_stage_incomplete' };
  const before = new Set(operation.beforeAttachmentIds);
  const after = current.submission.attachments;
  const newItems = after.filter(item => !before.has(item.id));
  const expectedName = operation.snapshot?.name;
  const newItem = newItems[0];
  const driveId = newItem?.sourceUrl?.match(/^https:\/\/drive\.google\.com\/file\/d\/([^/]+)\/view(?:\?.*)?$/)?.[1];
  if (current.type !== 'assignment' || current.submission.state !== 'not_submitted' || !current.capabilities.upload.supported || !sameIds(after.filter(item => before.has(item.id)).map(item => item.id), operation.beforeAttachmentIds) || newItems.length !== 1 || !expectedName || newItem?.name !== expectedName || newItem?.kind !== 'drive_binary' || !(operation.driveFileId && driveId === operation.driveFileId) && !(operation.snapshot?.sha256 && downloadedSha256 === operation.snapshot.sha256))
    return { verdict: 'unknown', evidence: 'attachment_readback_ambiguous' };
  return { verdict: 'succeeded', evidence: `classroom_attachment_id:${newItem.id}` };
}

export class BrowserAdapter implements ClassroomAdapter {
  private context?: BrowserContext;
  private unlock?: () => Promise<void>;
  private headed = false;
  private status: 'not_started' | 'headless' | 'manual_login' | 'unavailable' = 'not_started';
  constructor(private config: Config) {}
  private teacher = new TeacherBrowser(() => this.readyPage(), async page => {
    if (await this.identity(page) !== await readFile(join(this.config.stateDir, 'account.sha256'), 'utf8')) throw new ApiFailure('account_mismatch');
  });
  teacherCourses() { return this.teacher.courses(); }
  teacherAssignments(courseId: string, offset: number, limit: number) { return this.teacher.assignments(courseId, offset, limit); }
  teacherAssignment(target: Target) { return this.teacher.assignment(target); }
  teacherMaterialDownload(target: Target, attachmentId: string, format?: DownloadFormat) { return this.teacher.downloadMaterial(target, attachmentId, format); }
  teacherSubmissions(target: Target, offset: number, limit: number) { return this.teacher.submissions(target, offset, limit); }
  teacherSubmission(target: Target, studentId: string) { return this.teacher.submission(target, studentId); }
  teacherCreateAssignment(courseId: string, body: CreateAssignment, before: () => Promise<void>) { return this.teacher.createAssignment(courseId, body, before); }
  teacherSetGrade(target: Target, studentId: string, body: GradeBody, before: () => Promise<void>) { return this.teacher.setGrade(target, studentId, body, before); }
  teacherReturn(target: Target, studentId: string, body: ExpectedWork, before: () => Promise<void>) { return this.teacher.returnWork(target, studentId, body, before); }
  teacherDownload(target: Target, studentId: string, attachmentId: string, format?: DownloadFormat) { return this.teacher.download(target, studentId, attachmentId, format); }
  browserStatus() { return this.status; }
  loginState() {
    const child = this.nativeProcess;
    return { nativeAlive: !!child && child.exitCode === null && child.signalCode === null, finished: this.loginFinished };
  }
  finishLogin(token: string): boolean {
    const child = this.nativeProcess;
    if (!this.finishToken || !child || child.exitCode !== null || child.signalCode !== null || Date.now() - this.finishTokenAt > 15 * 60 * 1000) return false;
    const given = Buffer.from(token); const expected = Buffer.from(this.finishToken);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
    this.finishToken = undefined; this.loginFinished = true;
    return true;
  }
  signalLoginFinish(): boolean {
    const child = this.nativeProcess;
    if (!child || child.exitCode !== null || child.signalCode !== null) return false;
    this.finishToken = undefined; this.loginFinished = true;
    return true;
  }
  private nativeProcess?: ChildProcess;
  private finishToken?: string;
  private finishTokenAt = 0;
  private loginFinished = false;
  private async waitForNativeExit(child: ChildProcess, timeoutMs = 5000): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const onExit = () => {
        if (timer) clearTimeout(timer);
        child.removeListener('exit', onExit);
        resolve();
      };
      timer = setTimeout(() => {
        child.removeListener('exit', onExit);
        reject(new ApiFailure('native_process_exit_timeout', 503));
      }, timeoutMs);
      child.once('exit', onExit);
      try { child.kill('SIGTERM'); } catch {}
    });
  }
  private async open(headless: boolean): Promise<BrowserContext> {
    if (this.nativeProcess && this.nativeProcess.exitCode === null && this.nativeProcess.signalCode === null) {
      throw new ApiFailure('browser_unavailable', 503);
    }
    if (this.context && this.headed === !headless) return this.context;
    // Session cookies are not persisted by Chromium when switching browser modes.
    const cookies = await this.context?.cookies();
    if (this.context) { await this.context.close(); this.context = undefined; }
    if (!this.unlock) {
      const profile = join(this.config.stateDir, 'profile');
      await secureDirectory(profile);
      try { this.unlock = await profileLock(this.config.stateDir); }
      catch { throw new ApiFailure('browser_unavailable', 503); }
    }
    try {
      const ignoreDefaultArgs = (process.platform === 'darwin' && this.config.role === 'teacher')
        ? ['--use-mock-keychain', '--password-store=basic']
        : undefined;
      const context = await chromium.launchPersistentContext(join(this.config.stateDir, 'profile'), {
        ...(process.platform === 'linux' ? { executablePath: '/usr/bin/chromium' } : { channel: 'chrome' }),
        ...(ignoreDefaultArgs ? { ignoreDefaultArgs } : {}),
        chromiumSandbox: true,
        headless, acceptDownloads: true,
      });
      this.context = context;
      if (cookies) await context.addCookies(cookies);
      this.headed = !headless;
      this.status = headless ? 'headless' : 'manual_login';
      context.on('close', () => {
        if (this.context === context) { this.context = undefined; this.headed = false; this.status = 'unavailable'; }
      });
      return context;
    } catch {
      await this.close();
      this.status = 'unavailable';
      throw new ApiFailure('browser_unavailable', 503);
    }
  }
  private async page(headless = true): Promise<Page> {
    const context = await this.open(headless);
    return context.pages()[0] ?? context.newPage();
  }
  private async identity(page: Page): Promise<string | null> {
    const labels = await page.evaluate(() => [...document.querySelectorAll('a[href^="https://accounts.google.com/"][aria-label]')]
      .map(a => a.getAttribute('aria-label') ?? ''));
    return accountFingerprint(labels);
  }
  private async boundIdentity(fingerprint: string, bind: boolean): Promise<boolean | null> {
    const file = join(this.config.stateDir, 'account.sha256');
    await secureDirectory(this.config.stateDir);
    if (bind) {
      try {
        const handle = await open(file, 'wx', 0o600);
        try { await handle.writeFile(fingerprint); await handle.sync(); } finally { await handle.close(); }
        const directory = await open(this.config.stateDir, 'r');
        try { await directory.sync(); } finally { await directory.close(); }
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
    try {
      const info = await lstat(file);
      if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new ApiFailure('account_mismatch');
      return (await readFile(file, 'utf8')) === fingerprint;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  private async inspect(headless: boolean, bind = false): Promise<Session> {
    const context = await this.open(headless);
    try {
      const page = context.pages()[0] ?? await context.newPage();
      const proof = browserReadScope.getStore();
      if ((headless && !(proof?.has(page) && page.url() === classroomUrl)) || page.url() === 'about:blank') {
        proof?.delete(page);
        await page.goto(classroomUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      }
      const host = new URL(page.url()).hostname;
      if (host === 'accounts.google.com') return { state: 'login_required', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true, reason: 'google_sign_in_page' };
      if (host !== 'classroom.google.com') return { state: 'unknown', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true, reason: 'unexpected_navigation' };
      await page.locator('a[href^="https://accounts.google.com/"][aria-label]').first().waitFor({ timeout: 12_000 });
      const fingerprint = await this.identity(page);
      if (!fingerprint) return { state: 'unknown', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true, reason: 'account_identity_unavailable' };
      const bound = await this.boundIdentity(fingerprint, bind);
      if (bound && headless) proof?.add(page);
      return { state: bound ? 'authenticated' : 'unknown', accountId: fingerprint, accountBound: bound === true,
        lastAccessProof: bound ? observedAt() : null, browserAvailable: true, reason: bound ? null : bound === false ? 'account_mismatch' : 'account_unbound' };
    } catch (error) {
      if (error instanceof ApiFailure) throw error;
      return { state: 'unknown', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: !!this.context, reason: 'navigation_unverified' };
    }
  }
  session() { return this.inspect(!this.headed); }
  async cancelRead() { if (!this.headed) await Promise.all(this.context?.pages().map(page => page.close({ runBeforeUnload: false })) ?? []); }
  private async setupNativeLogin(): Promise<Session> {
    if (this.nativeProcess && this.nativeProcess.exitCode === null && this.nativeProcess.signalCode === null) {
      // Re-running login attaches to the already-open dedicated window instead of spawning a second one.
      if (this.finishToken) this.finishTokenAt = Date.now();
      return { state: 'login_required', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true, reason: 'google_sign_in_page' };
    }
    if (this.context) {
      await this.context.close();
      this.context = undefined;
      this.headed = false;
    }
    const profile = join(this.config.stateDir, 'profile');
    await secureDirectory(profile);
    if (!this.unlock) {
      try { this.unlock = await profileLock(this.config.stateDir); }
      catch { throw new ApiFailure('profile_locked', 409); }
    }
    const chromePath = process.env.CLASSROOM_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    try {
      await lstat(chromePath);
    } catch {
      if (this.unlock) { const unlock = this.unlock; this.unlock = undefined; await unlock().catch(() => {}); }
      throw new ApiFailure('chrome_not_installed', 500);
    }
    let child: ChildProcess;
    this.finishToken = randomBytes(32).toString('hex');
    this.finishTokenAt = Date.now();
    this.loginFinished = false;
    const finishUrl = `http://127.0.0.1:${this.config.port}/session/login/finish#${this.finishToken}`;
    try {
      child = spawn(chromePath, [
        `--user-data-dir=${profile}`,
        // Scope background mode off so closing the last dedicated window can end the dedicated process.
        '--disable-background-mode',
        'https://classroom.google.com/',
        'https://drive.google.com/',
        finishUrl,
      ], { stdio: 'ignore', detached: false });
    } catch {
      this.finishToken = undefined;
      if (this.unlock) { const unlock = this.unlock; this.unlock = undefined; await unlock().catch(() => {}); }
      throw new ApiFailure('native_spawn_failed', 500);
    }

    try {
      await new Promise<void>((resolve, reject) => {
        const onSpawn = () => { cleanup(); resolve(); };
        const onError = (err: Error) => { cleanup(); reject(err); };
        const cleanup = () => {
          child.removeListener('spawn', onSpawn);
          child.removeListener('error', onError);
        };
        child.once('spawn', onSpawn);
        child.once('error', onError);
      });
    } catch {
      this.finishToken = undefined;
      if (this.unlock) { const unlock = this.unlock; this.unlock = undefined; await unlock().catch(() => {}); }
      this.status = 'unavailable';
      throw new ApiFailure('native_spawn_failed', 500);
    }

    this.nativeProcess = child;
    this.status = 'manual_login';
    child.on('error', () => {});
    const onExit = () => {
      if (this.nativeProcess === child) {
        this.nativeProcess = undefined;
        this.finishToken = undefined;
      }
      child.removeListener('exit', onExit);
    };
    child.once('exit', onExit);

    return {
      state: 'login_required',
      accountId: null,
      accountBound: false,
      lastAccessProof: null,
      browserAvailable: true,
      reason: 'google_sign_in_page',
    };
  }
  private async completeNativeLogin(): Promise<Session> {
    if (this.nativeProcess) {
      const child = this.nativeProcess;
      await this.waitForNativeExit(child, 5000);
      this.nativeProcess = undefined;
    }
    // The owned child has been terminated or has exited. Chromium owns stale Singleton* handling;
    // never unlink a live or foreign profile lock here. If the profile is still in use, inspect fails closed.
    this.loginFinished = false;
    this.finishToken = undefined;
    return this.inspect(true, true);
  }
  async login(): Promise<Session> {
    if (this.config.role === 'teacher' && process.platform === 'darwin') {
      return this.setupNativeLogin();
    }
    return this.inspect(false);
  }
  async completeLogin(): Promise<Session> {
    if (this.config.role === 'teacher' && process.platform === 'darwin') {
      return this.completeNativeLogin();
    }
    return this.inspect(true, true);
  }
  async close() {
    if (this.nativeProcess) {
      const child = this.nativeProcess;
      await this.waitForNativeExit(child, 5000);
      this.nativeProcess = undefined;
    }
    this.finishToken = undefined;
    this.loginFinished = false;
    await this.context?.close();
    this.context = undefined;
    this.headed = false;
    this.status = 'not_started';
    const unlock = this.unlock;
    if (unlock) { await unlock(); this.unlock = undefined; }
  }
  private async readyPage(): Promise<Page> {
    const session = await this.inspect(true);
    if (session.reason === 'account_mismatch' || session.reason === 'account_unbound') throw new ApiFailure('account_mismatch');
    if (session.state === 'login_required') throw new ApiFailure('login_required', 401);
    if (session.state !== 'authenticated') throw new ApiFailure('session_unverified', 503);
    return this.page(true);
  }
  async upcoming(week: 'current' | 'next'): Promise<Upcoming> {
    const page = await this.readyPage();
    const nav = page.locator('a[role="menuitem"][href*="/a/not-turned-in/all"]').first();
    await nav.waitFor({ timeout: 12_000 });
    const source = new URL((await nav.getAttribute('href'))!, page.url());
    if (source.origin !== new URL(classroomUrl).origin || !/^\/(?:u\/\d+\/)?a\/not-turned-in\/all$/.test(source.pathname)) throw new ApiFailure('unsupported_operation');
    await page.goto(source.href, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.getByRole('button', { name: /^На этой неделе \d+$/ }).waitFor({ timeout: 12_000 });
    const filter = page.getByRole('combobox', { name: 'Фильтр по курсам' });
    if (!/Все курсы/.test(await filter.innerText({ timeout: 3000 }))) throw new ApiFailure('unsupported_operation');
    const clock = await page.evaluate(() => ({ today: new Intl.DateTimeFormat('en-CA').format(new Date()), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }));
    const range = weekRange(clock.today, week);
    const limitations = ['assigned_view_only'];
    const groups: Upcoming['groups'] = [];
    const rows = new Map<string, Upcoming['items'][number]>();
    let withoutDeadlineCount: number | null = null;
    for (const label of ['Без срока сдачи', 'На этой неделе', 'Следующая неделя', 'Не сейчас']) {
      const button = page.locator('button[aria-controls][aria-expanded]').and(page.getByRole('button', { name: new RegExp(`^${label} \\d+$`) }));
      if (await button.count() !== 1) { limitations.push('group_unavailable'); continue; }
      const raw = await button.getAttribute('aria-label');
      const expectedCount = Number(raw?.match(/(\d+)$/)?.[1] ?? NaN);
      if (!Number.isSafeInteger(expectedCount)) { limitations.push('group_count_unavailable'); continue; }
      if (label === 'Без срока сдачи') { withoutDeadlineCount = expectedCount; continue; }
      const control = await button.getAttribute('aria-controls');
      if (!control || expectedCount > 400) { limitations.push('group_limit'); continue; }
      const group = page.locator(`[id=${JSON.stringify(control)}]`);
      if (expectedCount > 0) {
        if (await button.getAttribute('aria-expanded') !== 'true') await button.press('Enter', { timeout: 3000 });
        await group.locator('a[href*="/details"]').first().waitFor({ timeout: 5000 });
        for (let attempt = 0; attempt < 5; attempt++) {
          const more = group.getByRole('button', { name: 'Посмотреть всё', exact: true });
          if (await more.count() !== 1 || !await more.isVisible()) break;
          const before = await group.locator('a[href*="/details"]').count();
          await more.press('Enter', { timeout: 3000 });
          await page.waitForFunction(({ control, before }) => (document.getElementById(control)?.querySelectorAll('a[href*="/details"]').length ?? 0) > before, { control, before }, { timeout: 5000 }).catch(() => { limitations.push('group_expansion_incomplete'); });
        }
      }
      const entries = await group.locator('a[href*="/details"]').evaluateAll(anchors => anchors.slice(0, 400).map(node => {
        const a = node as HTMLAnchorElement;
        return { href: a.href, title: a.querySelector('.oDLUVd')?.textContent?.trim() ?? '',
          course: a.querySelector('.tWeh6:not(.iiWxqc)')?.textContent?.trim() ?? '', rawDeadline: a.querySelector('.oPfDcb, .iiWxqc')?.textContent?.trim() ?? '' };
      }));
      const seen = new Set<string>();
      for (const entry of entries) {
        const url = new URL(entry.href);
        const match = url.pathname.match(/^\/c\/([A-Za-z0-9_-]+)\/a\/([A-Za-z0-9_-]+)\/details$/);
        if (url.origin !== source.origin || !match || !entry.title || !entry.course) { limitations.push('row_unavailable'); continue; }
        seen.add(entry.href);
        rows.set(entry.href, { courseId: match[1], assignmentId: match[2], title: entry.title, course: entry.course, sourceUrl: entry.href,
          rawDeadline: entry.rawDeadline, deadline: deadlineFromTodo(entry.rawDeadline, clock.today) });
      }
      groups.push({ label, expectedCount, seenCount: seen.size });
      if (seen.size !== expectedCount) limitations.push('group_count_mismatch');
    }
    const fingerprint = await this.identity(page);
    if (!fingerprint || await this.boundIdentity(fingerprint, false) !== true) throw new ApiFailure('account_mismatch');
    const entries = [...rows.values()];
    const unresolved = entries.filter(row => !row.deadline.date);
    if (unresolved.length) limitations.push('unparsed_deadlines');
    return { week, ...range, timezone: clock.timezone, observedAt: observedAt(), sourceUrl: source.href,
      items: entries.filter(row => row.deadline.date && row.deadline.date >= range.weekStart && row.deadline.date <= range.weekEnd)
        .sort((a, b) => `${a.deadline.date} ${a.deadline.time ?? ''}`.localeCompare(`${b.deadline.date} ${b.deadline.time ?? ''}`)),
      unresolved, withoutDeadlineCount, groups, complete: false, limitations: [...new Set(limitations)] };
  }
  async courses(): Promise<ListResult<Course>> {
    const page = await this.readyPage();
    await page.locator('a[role="menuitem"][href*="/c/"]').first().waitFor({ timeout: 12_000 });
    const entries = await page.evaluate(() => {
      const seen = new Set<string>();
      return [...document.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"][href*="/c/"]')].flatMap(a => {
        if (new URL(a.href).hostname !== 'classroom.google.com') return [];
        const match = new URL(a.href).pathname.match(/^\/c\/([^/]+)$/);
        if (!match || seen.has(match[1])) return [];
        seen.add(match[1]);
        return [{ id: match[1], title: a.querySelector('.GRvzhf')?.textContent?.trim() ?? a.textContent?.trim() ?? '', sourceUrl: a.href }];
      });
    });
    return { items: entries.map(entry => ({ ...entry, observedAt: observedAt() })), complete: false,
      incompletenessReason: 'course_pagination_not_verified', observedAt: observedAt(), nextPage: null };
  }
  async assignments(courseId: string): Promise<ListResult<Assignment>> {
    const index = await this.assignmentIndex(courseId, 0, 12);
    const items: Assignment[] = [];
    for (const item of index.items) items.push(await this.assignment({ courseId, assignmentId: item.id, detailType: item.detailType }));
    return { ...index, items };
  }
  async assignmentIndex(courseId: string, offset: number, limit: number): Promise<ListResult<AssignmentReference>> {
    if (!sourceId.test(courseId)) throw new ApiFailure('invalid_request', 400);
    const courses = await this.courses();
    const course = courses.items.find(item => item.id === courseId);
    if (!course) throw new ApiFailure('access_denied', 403);
    const page = await this.page();
    await page.goto(course.sourceUrl!, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    const classwork = await page.locator('a[href*="/w/"][href$="/t/all"]').first().getAttribute('href', { timeout: 12_000 });
    if (!classwork) throw new ApiFailure('unsupported_operation', 501);
    await page.goto(new URL(classwork, page.url()).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    try { await page.locator('li[data-stream-item-id]').first().waitFor({ timeout: 8_000 }); }
    catch { return { items: [], complete: false, incompletenessReason: 'assignment_rows_not_loaded', observedAt: observedAt(), nextPage: null }; }
    const rows = page.locator('li[data-stream-item-id]:visible');
    if (await rows.count()) {
      const before = await rows.count();
      await rows.last().scrollIntoViewIfNeeded();
      await page.waitForFunction(count => [...document.querySelectorAll('li[data-stream-item-id]')]
        .filter(row => row.getClientRects().length > 0).length > count, before, { timeout: 1000 }).catch(() => {});
    }
    const count = await rows.count();
    const items: AssignmentReference[] = [];
    for (let i = offset; i < Math.min(count, offset + limit); i++) {
      const row = rows.nth(i);
      const title = (await row.innerText()).trim().split('\n')[0];
      if (!await row.locator('a[href*="/details"]').count()) await row.click({ timeout: 5_000 });
      const link = row.locator('a[href*="/details"]').first();
      await link.waitFor({ state: 'attached', timeout: 2500 }).catch(() => {});
      if (await link.count()) {
        const href = await link.getAttribute('href');
        const sourceUrl = href ? new URL(href, page.url()).href : null;
        const id = sourceUrl ? assignmentIdFromLink(sourceUrl, courseId) : null;
        const topic = await row.evaluate(element => element.closest('div.jHgkif[data-draggable-item-id]')?.querySelector('h2, h3')?.textContent ?? '');
        if (id && sourceUrl && !items.some(item => item.id === id)) items.push({ id, courseId, title,
          preview: `${topic}\n${await row.innerText()}`.slice(0, 12000), sourceUrl, detailType: new URL(sourceUrl).pathname.includes('/m/') ? 'material' : 'assignment' });
      }
    }
    return { items, complete: false, incompletenessReason: 'bounded_visible_ui_scan_topics_and_pagination_unverified',
      observedAt: observedAt(), nextPage: offset + limit < count ? String(offset + limit) : null };
  }
  async assignment(target: Target, materialsOnly = false, expectedAttachmentId?: string | string[]): Promise<Assignment> {
    if (!sourceId.test(target.courseId) || !sourceId.test(target.assignmentId)) throw new ApiFailure('invalid_request', 400);
    const page = await this.readyPage();
    const detailPath = `/c/${target.courseId}/${target.detailType === 'material' ? 'm' : 'a'}/${target.assignmentId}/details`;
    await page.goto(`${classroomUrl.slice(0, -1)}${detailPath}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (new URL(page.url()).pathname !== detailPath) throw new ApiFailure('access_denied', 403);
    await page.locator('[role="main"] h1.fOvfyc').waitFor({ timeout: 12_000 });
    if (await this.identity(page) !== await readFile(join(this.config.stateDir, 'account.sha256'), 'utf8')) throw new ApiFailure('account_mismatch');
    const expectedIds = typeof expectedAttachmentId === 'string' ? [expectedAttachmentId] : expectedAttachmentId ?? [];
    if (expectedIds.length) {
      // Classroom can render the heading before the requested attachment card.
      await page.waitForFunction(ids => ids.every(id => [...document.querySelectorAll('[role="main"] .D7N6he[data-parent-id] .t2wIBc')]
        .some(card => {
          const link = card.querySelector('a[href]');
          return card.getAttribute('data-attachment-id') === id && !!(link?.getAttribute('title') || link?.textContent?.trim());
        })), expectedIds, { timeout: 12_000 })
        .catch(() => { throw new ApiFailure('attachment_unavailable', 409); });
      if (await this.identity(page) !== await readFile(join(this.config.stateDir, 'account.sha256'), 'utf8')) throw new ApiFailure('account_mismatch');
    }
    const panel = !materialsOnly && target.detailType !== 'material' ? await settledSubmissionPanel(page) : await page.evaluate(readSubmissionPanel);
    const raw = await page.evaluate(() => {
      const main = document.querySelector('[role="main"]')!;
      const points = [...main.querySelectorAll<HTMLElement>('.CzuI5c > .YVvGBb')]
        .filter(node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden');
      const cards = (root: Element) => [...root.querySelectorAll('.t2wIBc')].map(card => {
        const link = card.querySelector<HTMLAnchorElement>('a[href]');
        return { id: card.getAttribute('data-attachment-id'), name: link?.getAttribute('title') ?? link?.textContent?.trim().split('\n')[0] ?? null, url: link?.href ?? null };
      });
      return { title: main.querySelector('h1.fOvfyc')?.textContent ?? '',
        points: points.length === 1 ? (points[0].querySelector('.PazDv')?.textContent ?? points[0].innerText) : null,
        text: (main.querySelector('.nGi02b') as HTMLElement | null)?.innerText ?? null,
        deadline: main.querySelector('.W4hhKd')?.textContent?.trim() ?? null,
        teacher: main.querySelector('.D7N6he[data-parent-id]') ? cards(main.querySelector('.D7N6he[data-parent-id]')!) : [] };
    });
    const teacherAttachments = raw.teacher.flatMap(card => { const item = cardAttachment(card, 'teacher'); return item ? [item] : []; });
    const studentAttachments = panel.student.flatMap(card => { const item = cardAttachment(card, 'student'); return item ? [item] : []; });
    const markDone = uniqueEnabledMarkDone(panel.buttons);
    const submit = uniqueEnabledSubmit(panel.buttons);
    const notSubmittedControl = markDone !== submit && (markDone || submit);
    const submittedControl = uniqueEnabledUndo(panel.buttons) && submittedStatus(panel.submissionStatus) && !notSubmittedControl;
    const ordinaryAssignment = panel.diagnostics.controls.add === 1 && notSubmittedControl;
    const panelReason = panel.diagnostics.reason;
    const renderedIdsComplete = panel.diagnostics.settled && !panelReason;
    const canTurnIn = renderedIdsComplete && ordinaryAssignment && (studentAttachments.length > 0 ? submit : markDone);
    const downloadable = teacherAttachments.some(item => item.availableDownloadFormats.length > 0);
    let { grade, maxPoints } = assignmentPoints(raw.points);
    if (!materialsOnly && target.detailType !== 'material' && grade === null && panel.submissionStatus === 'С оценкой') {
      const profile = assignmentPoints(await this.profilePoints(page, target));
      if (profile.grade !== null && (maxPoints === null || maxPoints === profile.maxPoints)) ({ grade, maxPoints } = profile);
    }
    return { id: target.assignmentId, courseId: target.courseId, title: raw.title, text: raw.text, sourceUrl: page.url(),
      type: ordinaryAssignment || submittedControl ? 'assignment' : 'unknown',
      deadline: deadlineFromDisplay(raw.deadline),
      maxPoints,
      teacherAttachments, submission: { state: submissionState(panel.submissionStatus, notSubmittedControl, submittedControl), rawState: panel.submissionStatus, grade, attachments: studentAttachments },
      capabilities: { download: { supported: downloadable, reason: downloadable ? null : 'no_verified_downloadable_attachment', verification: downloadable ? 'local_only' : 'unimplemented' },
        upload: { supported: renderedIdsComplete && ordinaryAssignment, reason: !renderedIdsComplete ? panelReason ?? 'attachment_panel_not_settled' : ordinaryAssignment ? null : 'submission_not_editable', verification: renderedIdsComplete && ordinaryAssignment ? 'local_only' : 'unimplemented' },
        turnIn: { supported: canTurnIn, reason: !renderedIdsComplete ? panelReason ?? 'attachment_panel_not_settled' : canTurnIn ? null : 'submission_not_editable', verification: canTurnIn ? 'local_only' : 'unimplemented' } }, ...(!materialsOnly && target.detailType !== 'material' ? { submissionDiagnostics: panel.diagnostics } : {}), observedAt: observedAt() };
  }
  private async profilePoints(detail: Page, target: Target): Promise<string | null> {
    const rowId = Buffer.from(target.assignmentId, 'base64').toString('utf8');
    if (!/^\d+$/.test(rowId)) return null;
    const page = await detail.context().newPage();
    const classworkPath = `/w/${target.courseId}/t/all`;
    try {
      await page.goto(`${classroomUrl.slice(0, -1)}${classworkPath}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (new URL(page.url()).pathname !== classworkPath) return null;
      const links = page.locator(`a[href*="/c/${target.courseId}/sp/"]`);
      await links.first().waitFor({ timeout: 8_000 });
      if (await this.identity(page) !== await readFile(join(this.config.stateDir, 'account.sha256'), 'utf8')) throw new ApiFailure('account_mismatch');
      if (await links.count() !== 1) return null;
      const profile = new URL((await links.getAttribute('href'))!, page.url());
      if (profile.origin !== classroomUrl.slice(0, -1) || !new RegExp(`^/c/${target.courseId}/sp/[A-Za-z0-9_-]+/all/default$`).test(profile.pathname)) return null;
      await page.goto(profile.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (page.url() !== profile.href) return null;
      await page.waitForFunction(id => document.querySelector(`[data-expandable-row-id="${id}"] [data-controller-loaded="true"]`), rowId, { timeout: 8_000 });
      if (await this.identity(page) !== await readFile(join(this.config.stateDir, 'account.sha256'), 'utf8')) throw new ApiFailure('account_mismatch');
      return await page.locator(`[data-expandable-row-id="${rowId}"]:visible`).evaluateAll(rows => {
        const labels = rows.length === 1 ? rows[0].querySelectorAll('.PazDv') : [];
        return labels.length === 1 ? labels[0].textContent : null;
      });
    } catch (error) {
      if (error instanceof errors.TimeoutError) return null;
      throw error;
    } finally { await page.close(); }
  }
  async download(target: Target, attachmentId: string, format: 'original' | 'pdf' | 'docx' | 'xlsx' | 'pptx'): Promise<DownloadData> {
    const assignment = await this.assignment(target, true, attachmentId);
    const attachment = assignment.teacherAttachments.find(item => item.id === attachmentId && item.availableDownloadFormats.includes(format));
    if (!attachment?.sourceUrl) throw new ApiFailure('unsupported_operation', 501);
    const viewer = await (await this.open(true)).newPage();
    return driveDownload(viewer, attachment.sourceUrl, async () => {
      if (await this.identity(await this.page(true)) !== await readFile(join(this.config.stateDir, 'account.sha256'), 'utf8')) throw new ApiFailure('account_mismatch');
    }, format);
  }
  async upload(target: Target, snapshotPath: string, name: string, beforeAttachmentIds: string[], record: (phase: 'file_selected' | 'classroom_add_clicked', driveFileId?: string) => Promise<void>): Promise<void> {
    const before = await this.assignment(target);
    if (before.type !== 'assignment' || before.submission.state !== 'not_submitted' || !before.capabilities.upload.supported || !sameIds(before.submission.attachments.map(item => item.id), beforeAttachmentIds)) throw new ApiFailure('state_conflict');
    const page = await this.page();
    const add = page.locator('aside button').filter({ hasText: 'Добавить или создать' });
    if (await add.count() !== 1) throw new ApiFailure('unsupported_operation', 501);
    await add.click();
    const file = page.getByRole('menuitem', { name: 'Файл', exact: true });
    if (await file.count() !== 1) throw new ApiFailure('unsupported_operation', 501);
    await file.click();
    let picker;
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidates = [];
      for (const frame of page.frames()) {
        if (new URL(frame.url(), classroomUrl).hostname === 'drive.google.com' && await frame.locator('input[type="file"]').count() === 1) candidates.push(frame);
      }
      if (candidates.length === 1) { picker = candidates[0]; break; }
      if (candidates.length > 1) throw new ApiFailure('unsupported_operation', 501);
      await page.waitForTimeout(500);
    }
    if (!picker) throw new ApiFailure('unsupported_operation', 501);
    const input = picker.locator('input[type="file"]');
    await input.setInputFiles({ name, mimeType: 'application/octet-stream', buffer: await readFile(snapshotPath) });
    const selected = picker.locator('[role="option"][data-id][aria-selected="true"]');
    await selected.first().waitFor({ timeout: 30_000 });
    if (await selected.count() !== 1 || await selected.getByText(name, { exact: true }).count() !== 1) throw new ApiFailure('outcome_unknown');
    const driveFileId = await selected.getAttribute('data-id');
    if (!driveFileId || !sourceId.test(driveFileId)) throw new ApiFailure('outcome_unknown');
    await record('file_selected', driveFileId);
    await addSelectedDriveFile(page, picker, driveFileId, name, async () => {}, () => record('classroom_add_clicked', driveFileId));
  }
  async attachExistingDriveFile(target: Target, driveFileId: string, name: string, beforeAttachmentIds: string[], beforeAdd: () => Promise<void>): Promise<void> {
    if (!sourceId.test(driveFileId)) throw new ApiFailure('invalid_request', 400);
    const before = await this.assignment(target);
    if (before.type !== 'assignment' || before.submission.state !== 'not_submitted' || !before.capabilities.upload.supported || !sameIds(before.submission.attachments.map(item => item.id), beforeAttachmentIds)) throw new ApiFailure('state_conflict');
    const page = await this.page();
    const add = page.locator('aside button').filter({ hasText: 'Добавить или создать' });
    if (await add.count() !== 1) throw new ApiFailure('unsupported_operation', 501);
    await add.click();
    const drive = page.getByRole('menuitem', { name: /Google\s*Диск/ });
    if (await drive.count() !== 1) throw new ApiFailure('unsupported_operation', 501);
    await drive.click();
    let picker;
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidates = page.frames().filter(frame => new URL(frame.url(), classroomUrl).hostname === 'drive.google.com' && new URL(frame.url(), classroomUrl).pathname === '/picker');
      if (candidates.length === 1) { picker = candidates[0]; break; }
      if (candidates.length > 1) throw new ApiFailure('unsupported_operation', 501);
      await page.waitForTimeout(500);
    }
    if (!picker) throw new ApiFailure('unsupported_operation', 501);
    const option = picker.locator(`[role="option"][data-id="${driveFileId}"]`);
    await option.waitFor({ timeout: 15_000 });
    if (await option.count() !== 1 || await option.getAttribute('aria-disabled') !== 'false' || await option.getByText(name, { exact: true }).count() !== 1) throw new ApiFailure('state_conflict');
    await option.click();
    await picker.locator(`[role="option"][data-id="${driveFileId}"][aria-selected="true"]`).waitFor({ timeout: 10_000 });
    if (await option.getAttribute('aria-selected') !== 'true') throw new ApiFailure('state_conflict');
    await addSelectedDriveFile(page, picker, driveFileId, name, beforeAdd, async () => {});
  }
  async turnIn(target: Target, expectedAttachmentIds: string[], beforeConfirm: () => Promise<void>): Promise<void> {
    const current = await this.assignment(target);
    if (current.type !== 'assignment' || current.submission.state !== 'not_submitted' || !current.capabilities.turnIn.supported || !sameIds(current.submission.attachments.map(item => item.id), expectedAttachmentIds)) throw new ApiFailure('state_conflict');
    const page = await this.page();
    const empty = expectedAttachmentIds.length === 0;
    const action = empty ? 'Отметить как выполненное' : 'Сдать';
    const button = page.locator('aside').getByRole('button', { name: action, exact: true });
    if (await button.count() !== 1 || !await button.isEnabled() || !await button.isVisible()) throw new ApiFailure('state_conflict');
    await button.click();
    const dialog = page.getByRole('dialog', { name: empty ? /^Отметить (?:задание )?как выполненное\?$/ : 'Сдать задание?', exact: true });
    await dialog.waitFor({ state: 'visible', timeout: 10_000 });
    const observed = await dialog.evaluate(element => ({
      title: element.querySelector('h2')?.textContent?.trim() ?? null,
      summary: element.querySelector('.qj5L0')?.textContent?.trim() ?? null,
      ids: [...element.querySelectorAll('a[data-attachment-id]')].map(link => link.getAttribute('data-attachment-id')),
      names: [...element.querySelectorAll('a[data-attachment-id]')].map(link => link.getAttribute('title')),
    }));
    if (empty) {
      const panel = await settledSubmissionPanel(page);
      if (!panel.diagnostics.settled || panel.diagnostics.reason || panel.student.length !== 0 || !uniqueEnabledMarkDone(panel.buttons) || observed.ids.length !== 0) throw new ApiFailure('state_conflict');
    } else if (!turnInDialogMatches(observed, current.title, expectedAttachmentIds)) throw new ApiFailure('state_conflict');
    const confirm = dialog.locator('button[data-mdc-dialog-action="ok"]').filter({ hasText: empty ? /^Отметить как выполненное$/ : /^Сдать$/ });
    if (await confirm.count() !== 1 || !await confirm.isEnabled()) throw new ApiFailure('state_conflict');
    await beforeConfirm();
    await confirm.click();
    await page.waitForFunction(() => {
      const aside = document.querySelector('aside');
      const status = aside?.querySelector('.n0c6Ke .u7S8tc')?.textContent?.trim();
      const undo = [...(aside?.querySelectorAll('button') ?? [])].filter(button => button.getClientRects().length > 0 && !button.disabled && button.textContent?.trim() === 'Отменить отправку');
      return (status === 'Сдано' || status === 'Сдано с опозданием') && undo.length === 1;
    }, undefined, { timeout: 45_000 });
  }
  async reconcile(operation: Operation): Promise<Readback> {
    const target = operation.request.target;
    if (!target) return { verdict: 'unknown', evidence: 'missing_target' };
    const current = await this.assignment(target);
    if (operation.request.route === 'upload') {
      const after = current.submission.attachments.filter(item => !operation.beforeAttachmentIds?.includes(item.id));
      const candidate = after.length === 1 ? after[0] : null;
      let digest: string | undefined;
      if (candidate?.sourceUrl && operation.snapshot && /^https:\/\/drive\.google\.com\/file\/d\/[^/]+\/view(?:\?.*)?$/.test(candidate.sourceUrl)) {
        const viewer = await (await this.open(true)).newPage();
        try {
          await viewer.goto(candidate.sourceUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
          if (new URL(viewer.url()).hostname === 'drive.google.com') {
            const button = viewer.getByRole('button', { name: 'Скачать' });
            await button.waitFor({ timeout: 15_000 });
            const [download] = await Promise.all([viewer.waitForEvent('download', { timeout: 30_000 }), button.click()]);
            if (!await download.failure()) {
              const file = await download.path();
              if (file && (await stat(file)).size === operation.snapshot.size) digest = createHash('sha256').update(await readFile(file)).digest('hex');
            }
          }
        } catch { /* Unverifiable readback remains unknown. */ }
        finally { await viewer.close(); }
      }
      return uploadReadback(operation, current, digest);
    }
    if (operation.request.route === 'turn-in') {
      const parsed = turnInBody.safeParse(operation.request.body);
      if (!parsed.success) return { verdict: 'unknown', evidence: 'turn_in_request_unavailable' };
      return current.submission.state === 'submitted' && sameIds(current.submission.attachments.map(item => item.id), parsed.data.expectedAttachmentIds)
        ? { verdict: 'succeeded', evidence: 'submitted_marker_and_attachment_set' }
        : { verdict: 'unknown', evidence: 'submitted_state_or_attachment_set_unverified' };
    }
    return { verdict: 'unknown', evidence: 'unsupported_reconciliation' };
  }
}
