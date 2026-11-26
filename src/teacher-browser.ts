import type { Page } from 'playwright';
import { ApiFailure } from './service.js';
import { cardAttachment } from './browser.js';
import { driveDownload } from './drive-download.js';
import { defaultFormat } from './files.js';
import type { DownloadFormat } from './attachment-source.js';
import type { Attachment, Course, DownloadData, ListResult, Target } from './contracts.js';
import { createAssignmentBody, expectedWork, gradeBody, teacherId, teacherTarget, workMatches, type CreateAssignment, type ExpectedWork, type GradeBody, type TeacherAssignment, type TeacherSubmission } from './teacher.js';

const origin = 'https://classroom.google.com';
const now = () => new Date().toISOString();
const prefix = (page: Page) => new URL(page.url()).pathname.match(/^\/u\/\d+/)?.[0] ?? '';
const bounded = <T>(items: T[], nextPage: string | null = null): ListResult<T> => ({ items, complete: false, incompletenessReason: 'visible_ui_only_pagination_unverified', nextPage, observedAt: now() });
const maxName = /^(Maximum point value|Максимальный балл|Максимальное количество баллов)$/;
const gradeName = /^(Edit mark|Edit grade|Изменить оценку|Оценка)$/;
const returnName = /^(Return work to 1 student|Вернуть работу 1 учащемуся|Вернуть работы 1 учащемуся|Вернуть)$/;
function points(raw: string): number | null {
  const match = raw.trim().match(/^(\d+(?:[.,]\d+)?)\s*(?:points?|балл(?:а|ов)?)?$/i);
  return match ? Number(match[1].replace(',', '.')) : null;
}
function grade(raw: string): number | null {
  if (/^(No mark|No grade|Без оценки|Нет оценки)$/.test(raw.trim())) return null;
  const match = raw.trim().match(/^(\d+(?:[.,]\d+)?)\s+(?:out of|из)\s+\d+(?:[.,]\d+)?$/i);
  if (!match) throw new ApiFailure('grade_unrecognized');
  return Number(match[1].replace(',', '.'));
}
function attachments(cards: { id: string | null; name: string | null; url: string | null }[], owner: 'teacher' | 'student'): Attachment[] {
  if (cards.some(c => !c.id || !c.name) || new Set(cards.map(c => c.id)).size !== cards.length) throw new ApiFailure('attachment_metadata_unverified');
  return cards.map(card => {
    const item = cardAttachment(card, 'teacher');
    if (!item) throw new ApiFailure('attachment_metadata_unverified');
    return { ...item, owner };
  });
}
const readCards = (root: Element) => [...root.querySelectorAll('.t2wIBc')].map(card => {
  const a = card.querySelector<HTMLAnchorElement>('a[href]');
  return { id: card.getAttribute('data-attachment-id'), name: a?.getAttribute('title') ?? a?.textContent?.trim() ?? null, url: a?.href ?? null };
});

/** Uses only the owning BrowserAdapter's page and account check; never opens a second profile. */
export class TeacherBrowser {
  constructor(private ready: () => Promise<Page>, private checked: (page: Page) => Promise<void>) {}
  private async navigate(page: Page, path: string) {
    const url = `${origin}${prefix(page)}${path}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (new URL(page.url()).origin !== origin || new URL(page.url()).pathname !== new URL(url).pathname) throw new ApiFailure('access_denied', 403);
    await page.locator('a[href^="https://accounts.google.com/"][aria-label]').first().waitFor({ timeout: 12_000 });
    await this.checked(page);
  }
  async courses(): Promise<ListResult<Course>> {
    const page = await this.ready();
    await page.locator('[role="menu"]').first().waitFor({ timeout: 12_000 });
    await page.locator('[role="menu"] [role="progressbar"]:visible, [role="menu"][aria-busy="true"]').first().waitFor({ state: 'hidden', timeout: 12_000 })
      .catch(() => { throw new ApiFailure('course_navigation_loading', 503); });
    const entries = await page.locator('[data-nav-menu-group="1"] + [role="group"] a[role="menuitem"]').evaluateAll(es => es.flatMap(e => {
      const a = e as HTMLAnchorElement; const url = new URL(a.href);
      const match = url.pathname.match(/^(?:\/u\/\d+)?\/c\/([A-Za-z0-9_-]+)$/);
      return url.origin === 'https://classroom.google.com' && match ? [{ id: match[1], title: a.getAttribute('aria-label') ?? a.textContent?.trim() ?? '', sourceUrl: url.href, observedAt: new Date().toISOString() }] : [];
    }));
    await this.checked(page);
    return bounded([...new Map(entries.map(entry => [entry.id, entry])).values()]);
  }
  private async coursePage(courseId: string): Promise<Page> {
    teacherId.parse(courseId);
    const page = await this.ready();
    await this.navigate(page, `/c/${courseId}`);
    const marks = page.locator(`a[href*="/c/${courseId}/gb/"]`);
    await marks.first().waitFor({ timeout: 8_000 }).catch(() => {});
    if (await marks.count() !== 1) throw new ApiFailure('teacher_role_required', 403);
    await this.checked(page);
    return page;
  }
  async assignments(courseId: string, offset: number, limit: number): Promise<ListResult<TeacherAssignment>> {
    const page = await this.coursePage(courseId);
    await this.navigate(page, `/w/${courseId}/t/all`);
    await page.getByRole('button', { name: /^(Create|Создать)$/ }).waitFor({ timeout: 12_000 });
    const rows = page.locator('li[data-stream-item-id]:visible');
    await rows.first().waitFor({ timeout: 3000 }).catch(() => {});
    const count = await rows.count(); const items: TeacherAssignment[] = [];
    for (let n = offset; n < Math.min(count, offset + limit); n++) {
      const row = rows.nth(n);
      const toggle = row.locator('[aria-expanded]').first();
      if (await toggle.count() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.press('Enter');
      const details = row.locator('a[aria-label][href$="/details"]');
      await details.first().waitFor({ timeout: 2000 }).catch(() => {});
      if (await details.count() !== 1) throw new ApiFailure('assignment_row_unverified');
      const detailSource = new URL((await details.getAttribute('href'))!, page.url());
      const material = detailSource.pathname.match(/^(?:\/u\/\d+)?\/c\/([^/]+)\/m\/([A-Za-z0-9_-]+)\/details$/);
      if (detailSource.origin === origin && material?.[1] === courseId) continue;
      const link = row.locator('a[aria-label][href*="/a/"][href$="/details"]');
      if (await link.count() !== 1) throw new ApiFailure('assignment_row_unverified');
      const source = new URL((await link.getAttribute('href'))!, page.url());
      const match = source.pathname.match(/^(?:\/u\/\d+)?\/c\/([^/]+)\/a\/([A-Za-z0-9_-]+)\/details$/);
      if (source.origin !== origin || match?.[1] !== courseId) throw new ApiFailure('state_conflict');
      items.push({ courseId, id: match[2], title: await toggle.getAttribute('aria-label') ?? (await row.innerText()).split('\n')[0], text: null, maxPoints: null, attachments: [], sourceUrl: source.href, observedAt: now() });
    }
    await this.checked(page);
    return bounded(items, offset + limit < count ? String(offset + limit) : null);
  }
  async assignment(target: Target): Promise<TeacherAssignment> {
    teacherTarget.parse(target);
    const page = await this.coursePage(target.courseId);
    await this.navigate(page, `/c/${target.courseId}/a/${target.assignmentId}/details`);
    await page.locator('[role="main"] h1.fOvfyc').waitFor({ timeout: 12_000 });
    const main = page.locator('[role="main"]');
    const title = await main.locator('h1.fOvfyc').innerText();
    const instructions = main.locator('.nGi02b');
    const rawPoints = main.locator('.CzuI5c > .YVvGBb');
    const result = { courseId: target.courseId, id: target.assignmentId, title, text: await instructions.count() ? await instructions.innerText() : '',
      maxPoints: await rawPoints.count() === 1 ? points(await rawPoints.innerText()) : null,
      attachments: attachments(await main.evaluate(readCards), 'teacher'), sourceUrl: page.url(), observedAt: now() };
    await this.checked(page); return result;
  }
  private async submissionPage(target: Target, studentId?: string) {
    teacherTarget.parse(target); if (studentId) teacherId.parse(studentId);
    const page = await this.coursePage(target.courseId);
    await this.navigate(page, `/c/${target.courseId}/a/${target.assignmentId}/submissions/by-status/and-sort-name/${studentId ? `student/${studentId}` : 'all/all'}`);
    await page.getByRole('combobox', { name: maxName }).waitFor({ timeout: 12_000 });
    await page.locator('table').filter({ has: page.locator('tr[data-student-id]') }).first().waitFor({ timeout: 4000 }).catch(() => {});
    await this.checked(page); this.currentPage = page; return page;
  }
  private async rows(page: Page, target: Target, studentId?: string): Promise<TeacherSubmission[]> {
    const control = page.getByRole('combobox', { name: maxName });
    const maximum = points(await control.inputValue());
    const selector = studentId ? `tr[data-student-id]:has(a[href$="/student/${studentId}"])` : 'tr[data-student-id]';
    await page.waitForFunction(selector => [...document.querySelectorAll(selector)].every(row =>
      [...row.querySelectorAll('.hDVLxe .PazDv')].some(label => label.textContent?.trim())), selector, { timeout: 8000 })
      .catch(() => { throw new ApiFailure('grade_unavailable', 503); });
    const raw = await page.locator(selector).evaluateAll(es => es.map(e => {
      const a = e.querySelector<HTMLAnchorElement>('a[href*="/student/"]');
      let previous = e.previousElementSibling;
      while (previous && !previous.hasAttribute('data-bucket')) previous = previous.previousElementSibling;
      return { numericId: e.getAttribute('data-student-id'), href: a?.href, name: a?.textContent?.trim() ?? '',
        bucket: previous?.getAttribute('data-bucket') ?? null,
        label: [...e.querySelectorAll('.hDVLxe .PazDv')].map(n => n.textContent?.trim() ?? '').filter(Boolean).at(-1) ?? '',
        raw: (e as HTMLElement).innerText };
    }));
    const ids = new Set<string>();
    return raw.flatMap(r => {
      if (!r.href) throw new ApiFailure('student_identity_unverified');
      const url = new URL(r.href); const m = url.pathname.match(/\/c\/([^/]+)\/a\/([^/]+)\/submissions\/by-status\/and-sort-name\/student\/([A-Za-z0-9_-]+)$/);
      if (url.origin !== origin || m?.[1] !== target.courseId || m[2] !== target.assignmentId || ids.has(m[3])) throw new ApiFailure('student_identity_unverified');
      if (!r.numericId || Buffer.from(m[3], 'base64').toString() !== r.numericId) throw new ApiFailure('student_identity_unverified');
      ids.add(m[3]);
      if (studentId && m[3] !== studentId) return [];
      return [{ ...target, studentId: m[3], studentName: r.name, state: ({ done: 'submitted', returned: 'returned', 'not-done': 'assigned' } as const)[r.bucket as 'done'] ?? 'unknown', rawState: r.bucket ?? '',
        grade: grade(r.label), maxPoints: maximum, attachments: [], text: '', detailLoaded: false, sourceUrl: r.href, observedAt: now() }];
    });
  }
  async submissions(target: Target, offset: number, limit: number): Promise<ListResult<TeacherSubmission>> {
    const page = await this.submissionPage(target);
    const all = await this.rows(page, target); await this.checked(page);
    return bounded(all.slice(offset, offset + limit), offset + limit < all.length ? String(offset + limit) : null);
  }
  async submission(target: Target, studentId: string): Promise<TeacherSubmission> {
    const page = await this.submissionPage(target, studentId);
    const work = (await this.rows(page, target, studentId)).find(row => row.studentId === studentId);
    if (!work) throw new ApiFailure('student_not_found', 404);
    const heading = page.locator(`h2 a[href*="/sp/${studentId}/"]`);
    await heading.waitFor({ timeout: 8000 });
    const panel = page.locator('.ALvsPd').filter({ has: heading });
    if (await panel.count() !== 1) throw new ApiFailure('submission_panel_unverified');
    // shortcut: a settled visible panel cannot prove unseen virtualized content; revisit when Google exposes a completion marker.
    let snapshot = ''; let stableSince = Date.now(); const deadline = Date.now() + 8000;
    while (true) {
      const current = JSON.stringify(await panel.evaluate(readCards));
      const loading = await panel.locator('[role="progressbar"]:visible, [aria-busy="true"]:visible').count();
      if (loading || current !== snapshot) { snapshot = current; stableSince = Date.now(); }
      if (!loading && Date.now() - stableSince >= 500) break;
      if (Date.now() >= deadline) throw new ApiFailure('submission_panel_unverified');
      await page.waitForTimeout(100);
    }
    const cards = await panel.evaluate(readCards);
    work.attachments = attachments(cards, 'student'); work.detailLoaded = true;
    // Classroom's work cards link to its grading viewer; resolve only IDs exposed by that viewer's file menu.
    const unresolved = work.attachments.filter(a => a.sourceUrl && new URL(a.sourceUrl).origin === origin && new URL(a.sourceUrl).pathname.includes('/g/tg/'));
    if (unresolved.length) {
      const viewer = await page.context().newPage();
      try {
        const url = new URL(unresolved[0].sourceUrl!);
        if (url.pathname !== `/g/tg/${target.courseId}/${target.assignmentId}` || url.hash.split('&')[0] !== `#u=${studentId}`) throw new ApiFailure('state_conflict');
        await viewer.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await viewer.locator('[data-selection-id][data-url]').first().waitFor({ timeout: 12_000 });
        await this.checked(viewer);
        const links = await viewer.locator('[data-selection-id][data-url]').evaluateAll(es => es.map(e => ({ id: e.getAttribute('data-selection-id')?.replace(/^m:/, ''), url: e.getAttribute('data-url') })));
        work.attachments = work.attachments.map(a => {
          if (!unresolved.some(u => u.id === a.id)) return a;
          const candidates = links.filter(l => l.id === a.id);
          if (candidates.length !== 1 || !candidates[0].url) throw new ApiFailure('attachment_metadata_unverified');
          return attachments([{ id: a.id, name: a.name, url: candidates[0].url }], 'student')[0];
        });
      } finally { await viewer.close(); }
    }
    const flatFiles = work.attachments.filter(a => a.sourceUrl && new URL(a.sourceUrl).origin === origin && new URL(a.sourceUrl).pathname.includes('/submissions/flat/'));
    for (const file of flatFiles) {
      const url = new URL(file.sourceUrl!);
      const path = url.pathname.replace(/^\/u\/\d+/, '');
      const scope = `/c/${target.courseId}/a/${target.assignmentId}/submissions/flat/and-sort-name/student/${studentId}/m/`;
      if (url.username || url.password || url.hash || !path.startsWith(scope) || !/^[A-Za-z0-9_-]+$/.test(path.slice(scope.length))) throw new ApiFailure('state_conflict');
      const viewer = await page.context().newPage();
      try {
        await viewer.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        const current = new URL(viewer.url());
        if (current.origin !== origin || current.pathname.replace(/^\/u\/\d+/, '') !== path || current.hash) throw new ApiFailure('state_conflict');
        await viewer.waitForFunction(name => [...document.querySelectorAll('a[aria-label][href]')].some(a => a.getAttribute('aria-label')?.endsWith(`: ${name}`)), file.name, { timeout: 12_000 });
        await this.checked(viewer);
        const links = [...new Set(await viewer.locator('a[aria-label][href]').evaluateAll((nodes, name) => nodes
          .filter(a => a.getAttribute('aria-label')?.endsWith(`: ${name}`))
          .map(a => (a as HTMLAnchorElement).href), file.name))];
        if (links.length !== 1) throw new ApiFailure('attachment_metadata_unverified');
        const resolved = attachments([{ id: file.id, name: file.name, url: links[0] }], 'student')[0];
        if (!resolved.availableDownloadFormats.length) throw new ApiFailure('attachment_metadata_unverified');
        work.attachments = work.attachments.map(a => a.id === file.id ? resolved : a);
      } finally { await viewer.close(); }
    }
    await this.checked(page); return work;
  }
  async setGrade(target: Target, studentId: string, body: GradeBody, before: () => Promise<void>) {
    gradeBody.parse(body); const work = await this.submission(target, studentId);
    if (!workMatches(work, body) || work.maxPoints === null || body.grade > work.maxPoints) throw new ApiFailure('state_conflict');
    const page = await this.readyForExisting(target, studentId);
    const row = page.locator(`tr[data-student-id="${Buffer.from(studentId, 'base64').toString()}"]`);
    await row.locator('[data-submission-id][tabindex="0"]').click({ timeout: 5000 });
    const input = row.getByRole('textbox', { name: gradeName });
    await input.waitFor({ timeout: 3000 }); await this.checked(page);
    await before(); // Input events may autosave, so journal before entering the grade.
    const ackDeadline = Date.now() + this.gradeSaveTimeoutMs;
    const markerVisible = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('*')]
      .some(node => node.childElementCount === 0 && /^(Saving(?:…|\.\.\.)|Сохранение(?:…|\.\.\.))$/.test(node.textContent?.trim() ?? '')
        && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden'));
    await input.fill(String(body.grade)); await input.press('Tab');
    let seenSaving = false, acknowledged = false;
    while (Date.now() < ackDeadline) {
      const visible = await markerVisible();
      if (visible) seenSaving = true;
      else if (seenSaving) { acknowledged = true; break; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!acknowledged) throw new ApiFailure('grade_persistence_timeout', 503);
    const persisted = new RegExp(`^\\s*${body.grade}\\s*(?:out of|из|/)\\s*${work.maxPoints}\\s*$`);
    await row.locator('.hDVLxe .PazDv').filter({ hasText: persisted }).first().waitFor({ state: 'visible', timeout: this.gradeSaveTimeoutMs })
      .catch(() => { throw new ApiFailure('grade_persistence_timeout', 503); });
  }
  private gradeSaveTimeoutMs = 15_000;
  private currentPage?: Page;
  private async readyForExisting(target: Target, studentId: string) {
    // Retain the detail page; calling ready() again would navigate away from the checked snapshot.
    const page = this.currentPage;
    if (!page || !new URL(page.url()).pathname.endsWith(`/c/${target.courseId}/a/${target.assignmentId}/submissions/by-status/and-sort-name/student/${studentId}`)) throw new ApiFailure('state_conflict');
    await this.checked(page); return page;
  }
  async returnWork(target: Target, studentId: string, body: ExpectedWork, before: () => Promise<void>) {
    expectedWork.parse(body); const work = await this.submission(target, studentId);
    if (!workMatches(work, body) || work.state !== 'submitted' || work.grade === null) throw new ApiFailure('state_conflict');
    const page = await this.readyForExisting(target, studentId);
    const selected = page.locator('tr[data-student-id] input[type="checkbox"]:checked');
    const selectedCount = await selected.count();
    for (let n = 0; n < selectedCount && await selected.count(); n++) await selected.first().uncheck();
    if (await selected.count()) throw new ApiFailure('state_conflict');
    const row = page.locator(`tr[data-student-id="${Buffer.from(studentId, 'base64').toString()}"]`);
    await row.getByRole('checkbox').check();
    if (await page.locator('tr[data-student-id] input[type="checkbox"]:checked').count() !== 1) throw new ApiFailure('state_conflict');
    await page.getByRole('button', { name: returnName }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ timeout: 5000 });
    const heading = dialog.getByRole('heading', { name: /^(Return work to 1 student\?|Вернуть работу 1 учащемуся\?|Вернуть работы 1 учащемуся\?)$/ });
    const confirmation = await dialog.innerText();
    const confirmedPoints = confirmation.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s+points?\s+out of a possible\s+(\d+(?:[.,]\d+)?)(?=\s|$)/);
    if (await heading.count() !== 1 || !confirmation.includes(work.studentName) || !confirmedPoints
      || Number(confirmedPoints[1].replace(',', '.')) !== work.grade || Number(confirmedPoints[2].replace(',', '.')) !== work.maxPoints) throw new ApiFailure('return_confirmation_unverified');
    await this.checked(page); await before();
    await dialog.getByRole('button', { name: /^(Return|Вернуть)$/ }).click();
    await dialog.waitFor({ state: 'hidden', timeout: 20_000 });
  }
  async createAssignment(courseId: string, body: CreateAssignment, before: () => Promise<void>): Promise<TeacherAssignment> {
    createAssignmentBody.parse(body);
    const page = await this.coursePage(courseId);
    await this.navigate(page, `/w/${courseId}/t/all`);
    const create = page.getByRole('button', { name: /^(Create|Создать)$/ });
    await create.waitFor({ timeout: 12_000 });
    const rows = page.locator('li[data-stream-item-id]');
    const oldIds = await rows.evaluateAll(es => es.map(e => e.getAttribute('data-stream-item-id')));
    if (await rows.filter({ hasText: body.title }).count()) throw new ApiFailure('assignment_title_conflict');
    await create.click(); await page.getByRole('menuitem', { name: /^(Assignment|Задание)$/ }).click();
    const title = page.getByRole('textbox', { name: /^(Title\s*\*|Название\s*\*)$/ });
    await title.waitFor({ timeout: 8000 }); await this.checked(page); await before();
    await title.fill(body.title);
    await page.getByRole('textbox', { name: /^(Instructions \(optional\)|Инструкции \(необязательно\))$/ }).fill(body.text);
    const maximum = page.getByRole('combobox', { name: maxName });
    await maximum.fill(String(body.maxPoints)); await maximum.press('Tab');
    if (points(await maximum.inputValue()) !== body.maxPoints) throw new ApiFailure('state_conflict');
    await this.checked(page);
    await page.getByRole('button', { name: /^(Assign|Создать задание)$/ }).click();
    await title.waitFor({ state: 'hidden', timeout: 30_000 });
    const candidates = rows.filter({ hasText: body.title });
    if (await candidates.count() !== 1 || oldIds.includes(await candidates.getAttribute('data-stream-item-id'))) throw new ApiFailure('created_assignment_unverified');
    const toggle = candidates.locator('[aria-expanded]').first();
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.press('Enter');
    const link = candidates.locator('a[aria-label][href*="/a/"][href$="/details"]');
    await link.waitFor({ timeout: 5000 });
    const href = new URL((await link.getAttribute('href'))!, page.url());
    const id = href.pathname.match(/\/a\/([A-Za-z0-9_-]+)\/details$/)?.[1];
    if (!id || href.origin !== origin || !href.pathname.includes(`/c/${courseId}/a/`)) throw new ApiFailure('created_assignment_unverified');
    return this.assignment({ courseId, assignmentId: id });
  }
  async download(target: Target, studentId: string, attachmentId: string, format?: DownloadFormat): Promise<DownloadData> {
    const work = await this.submission(target, studentId);
    const file = work.attachments.find(a => a.id === attachmentId);
    return this.downloadFile(file, await this.readyForExisting(target, studentId), format);
  }
  async downloadMaterial(target: Target, attachmentId: string, format?: DownloadFormat): Promise<DownloadData> {
    const assignment = await this.assignment(target);
    return this.downloadFile(assignment.attachments.find(a => a.id === attachmentId), await this.ready(), format);
  }
  private async downloadFile(file: Attachment | undefined, page: Page, requestedFormat?: DownloadFormat): Promise<DownloadData> {
    if (!file?.sourceUrl) throw new ApiFailure('unsupported_operation', 501);
    const format = requestedFormat ?? defaultFormat(file);
    if (!file.availableDownloadFormats.includes(format)) throw new ApiFailure('unsupported_operation', 501);
    const viewer = await page.context().newPage();
    return driveDownload(viewer, file.sourceUrl, () => this.checked(page), format);
  }
}
