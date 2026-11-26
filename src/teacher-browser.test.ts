import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserAdapter, accountFingerprint } from './browser.js';
import type { ClassroomAdapter } from './contracts.js';

const target = { courseId: 'course', assignmentId: 'work' };
const prefix = '/u/2';
const root = `${prefix}/c/course/a/work/submissions/by-status/and-sort-name`;
const identity = '<a href="https://accounts.google.com/" aria-label="Google Account: teacher@example.test">Account</a>';
const navigation = `<div role="menu"><div data-nav-menu-group="1"></div><div role="group"><a role="menuitem" href="${prefix}/c/course">Course</a></div></div><a href="${prefix}/c/course/gb/sort-name/default">Marks</a><a href="${prefix}/w/course/t/all">Classwork</a>`;
const row = (label = 'No mark') => `<tr data-student-id="123" data-submission-id="123"><td><input type="checkbox" aria-label="Test Student"></td><td><a href="${root}/student/MTIz">Test Student</a></td><td><div data-submission-id="123" tabindex="0"><div class="hDVLxe"><span class="PazDv">${label}</span></div><span role="button" aria-label="Add grade for Test Student"></span></div></td></tr>`;
const content = (options: { grade?: string; duplicate?: boolean; role?: boolean } = {}) => `${identity}${options.role === false ? '' : navigation}<a href="${root}/list">Student work</a><input role="combobox" aria-label="Maximum point value" value="10 points"><table aria-label="Students"><tbody><tr data-bucket="done"><td>Handed in</td></tr>${row(options.grade)}${options.duplicate ? row() : ''}</tbody></table><div class="ALvsPd"><h2><a href="${prefix}/c/course/sp/MTIz/all/default">Test Student</a></h2><div class="t2wIBc" data-attachment-id="-45"><a href="https://drive.google.com/file/d/file/view" title="answer.pdf">answer.pdf</a></div></div>`;
async function fixture(body: string | ((url: string) => string)) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext(); const page = await context.newPage(); const dir = await mkdtemp(join(tmpdir(), 'teacher-browser-'));
  await writeFile(join(dir, 'account.sha256'), accountFingerprint(['Google Account: teacher@example.test'])!, { mode: 0o600 });
  await context.route('https://classroom.google.com/**', route => route.fulfill({ contentType: 'text/html', body: typeof body === 'function' ? body(route.request().url()) : body }));
  await page.goto(`https://classroom.google.com${prefix}/h`);
  const adapter = new BrowserAdapter({ stateDir: dir, uploadRoot: dir, downloadDir: dir, port: 1, maxUploadBytes: 1000, queueLimit: 1, queueWaitMs: 1000 });
  Object.defineProperty(adapter, 'readyPage', { value: async () => page });
  return { adapter: adapter as ClassroomAdapter, page, close: async () => { await browser.close(); await rm(dir, { recursive: true, force: true }); } };
}

function gradeScript(options: { delay?: number; persist?: boolean; marker?: boolean; rollback?: boolean } = {}) {
  return `<script>
(() => {
  const delay = ${options.delay ?? 0};
  const persist = ${options.persist !== false};
  const markerEnabled = ${options.marker !== false};
  const rollback = ${options.rollback === true};
  const cell = document.querySelector('[data-submission-id][tabindex="0"]');
  cell.addEventListener('click', () => {
    if (cell.querySelector('input')) return;
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Edit mark');
    input.addEventListener('blur', () => {
      const value = input.value;
      input.remove();
      const label = cell.querySelector('.PazDv');
      const marker = markerEnabled ? document.createElement('span') : null;
      if (marker) { marker.textContent = 'Saving...'; document.body.appendChild(marker); }
      if (rollback) {
        if (label) label.textContent = value + ' out of 10';
        setTimeout(() => { if (label) label.textContent = '7 out of 10'; }, 100);
        setTimeout(() => marker?.remove(), 250);
        return;
      }
      if (!persist) return;
      const commit = () => {
        if (label) label.textContent = value + ' out of 10';
        setTimeout(() => marker?.remove(), 200);
        window.saveGrade(value);
      };
      if (delay) setTimeout(commit, delay); else commit();
    });
    cell.appendChild(input);
  });
})();
</script>`;
}

test('teacher course discovery waits for loading and deduplicates responsive navigation', async () => {
  const f = await fixture(`${identity}<div role="menu"><div role="progressbar" aria-label="Loading…">Loading</div></div>`);
  try {
    assert.equal(await f.page.getByRole('progressbar').isVisible(), true);
    const reading = f.adapter.teacherCourses!();
    await f.page.waitForTimeout(150);
    await f.page.evaluate(html => {
      document.querySelector('[role="menu"]')!.outerHTML = html + html + '<div data-nav-menu-group="2"></div><div role="group"><a role="menuitem" href="/c/enrolled">Student course</a></div>';
    }, navigation);
    const result = await reading;
    assert.deepEqual(result.items.map(item => item.id), ['course']);
    assert.equal(result.complete, false);
  } finally { await f.close(); }
});

test('settled enrolled-only navigation is not reported as teaching a course', async () => {
  const f = await fixture(`${identity}<div role="menu"><div role="progressbar" hidden></div><div data-nav-menu-group="2"></div><div role="group"><a role="menuitem" href="/c/enrolled">Student course</a></div></div>`);
  try { assert.deepEqual((await f.adapter.teacherCourses!()).items, []); }
  finally { await f.close(); }
});

test('teacher assignment discovery expands an accessible row when a decorative layer intercepts pointer input', async () => {
  const f = await fixture(`${identity}${navigation}<button>Create</button><li data-stream-item-id="task" style="position:relative;width:300px;height:80px"><div role="button" tabindex="0" aria-expanded="false" aria-label="Task" style="height:40px" onkeydown="if(event.key==='Enter'){this.setAttribute('aria-expanded','true');this.parentElement.querySelector('a').hidden=false}">Task</div><div style="position:absolute;inset:0;z-index:1">Decorative layer</div><a hidden aria-label="View instructions" href="/u/2/c/course/a/task/details">View instructions</a></li>`);
  try {
    f.page.setDefaultTimeout(500);
    const result = await f.adapter.teacherAssignments!('course', 0, 10);
    assert.deepEqual(result.items.map(item => item.id), ['task']);
    assert.equal(await f.page.locator('[aria-expanded]').first().getAttribute('aria-expanded'), 'true');
  } finally { await f.close(); }
});

test('teacher assignment discovery ignores Classroom URLs inside instructions', async () => {
  const f = await fixture(`${identity}${navigation}<button>Create</button><li data-stream-item-id="task"><button aria-expanded="true" aria-label="Task">Task</button><a href="/c/course/a/other/details">Related task</a><a href="https://classroom.google.com/c/other/a/source/details">Source task</a><a aria-label="View instructions" href="/u/2/c/course/a/task/details">View instructions</a></li>`);
  try { assert.deepEqual((await f.adapter.teacherAssignments!('course', 0, 10)).items.map(item => item.id), ['task']); }
  finally { await f.close(); }
});

test('teacher work reads wait for an empty grade label to load without inventing zero', async () => {
  const f = await fixture(content({ grade: '' }) + `<script>setTimeout(() => {document.querySelector('.hDVLxe .PazDv').textContent='8 out of 10'}, 600)</script>`);
  try {
    const work = await f.adapter.teacherSubmission!(target, 'MTIz');
    assert.equal(work.grade, 8);
    assert.equal(work.maxPoints, 10);
  } finally { await f.close(); }
});

for (const viewer of ['flat', 'legacy'] as const) test(`teacher work resolves the selected ${viewer} viewer file to its Drive source`, async () => {
  const source = viewer === 'flat' ? `https://classroom.google.com/u/2/c/course/a/work/submissions/flat/and-sort-name/student/MTIz/m/file` : 'https://classroom.google.com/g/tg/course/work#u=MTIz';
  const f = await fixture(url => url.includes('/submissions/flat/') || url.includes('/g/tg/')
    ? identity + (viewer === 'flat' ? '<a aria-label="Open in new tab: answer.pdf" href="https://drive.google.com/file/d/resolved/view">Open</a>' : '<div data-selection-id="m:-45" data-url="https://drive.google.com/file/d/resolved/view">Selected file</div>')
    : content().replace('https://drive.google.com/file/d/file/view', source));
  try {
    const work = await f.adapter.teacherSubmission!(target, 'MTIz');
    assert.equal(work.attachments[0].sourceUrl, 'https://drive.google.com/file/d/resolved/view');
    assert.equal(work.attachments[0].kind, 'drive_binary');
    assert.equal(work.attachments[0].owner, 'student');
    assert.deepEqual(work.attachments[0].availableDownloadFormats, ['original']);
    assert.equal(f.page.context().pages().length, 1);
  } finally { await f.close(); }
});

test('teacher work rejects a flat file viewer scoped to another student', async () => {
  const f = await fixture(content().replace('https://drive.google.com/file/d/file/view', 'https://classroom.google.com/c/course/a/work/submissions/flat/and-sort-name/student/other/m/file'));
  try { await assert.rejects(f.adapter.teacherSubmission!(target, 'MTIz'), { code: 'state_conflict' }); }
  finally { await f.close(); }
});

test('teacher browser reads real row contract, preserves account prefix and student attachment ownership', async () => {
  const f = await fixture(content()); try {
    assert.ok(f.adapter.teacherSubmission, 'teacher submission adapter missing');
    const work = await f.adapter.teacherSubmission(target, 'MTIz');
    assert.equal(work.state, 'submitted'); assert.equal(work.grade, null); assert.equal(work.maxPoints, 10);
    assert.equal(work.attachments[0].owner, 'student'); assert.equal(work.attachments[0].id, '-45');
    assert.deepEqual(work.attachments[0].availableDownloadFormats, ['original']);
    assert.match(f.page.url(), /\/u\/2\//);
  } finally { await f.close(); }
});
test('teacher browser rejects student role, duplicate rows, unknown grade and changed account', async t => {
  for (const scenario of ['student-role', 'duplicate', 'unknown-grade', 'wrong-account']) await t.test(scenario, async () => {
    let html = content({ role: scenario !== 'student-role', duplicate: scenario === 'duplicate', grade: scenario === 'unknown-grade' ? 'Unrecognized value' : undefined });
    if (scenario === 'wrong-account') html = html.replace('teacher@example.test', 'other@example.test');
    const f = await fixture(html); try {
      assert.ok(f.adapter.teacherSubmission, 'teacher submission adapter missing');
      await assert.rejects(f.adapter.teacherSubmission(target, 'MTIz'));
    } finally { await f.close(); }
  });
});
test('teacher browser rejects stale grade before invoking journal or editing UI', async () => {
  const f = await fixture(content({ grade: '8 out of 10' })); let journaled = false;
  try {
    assert.ok(f.adapter.teacherSetGrade, 'teacher grade adapter missing');
    await assert.rejects(f.adapter.teacherSetGrade(target, 'MTIz', { grade: 9, expectedGrade: null, expectedState: 'submitted', expectedAttachmentIds: ['-45'] }, async () => { journaled = true; }), { code: 'state_conflict' });
    assert.equal(journaled, false);
  } finally { await f.close(); }
});

test('teacher grade journals before autosave and readback observes persisted value', async () => {
  let saved: number | null = null; let journaled = false;
  const f = await fixture(() => content({ grade: saved === null ? undefined : `${saved} out of 10` }) + gradeScript());
  try {
    await f.page.exposeFunction('saveGrade', (value: string) => { assert.equal(journaled, true); saved = Number(value); });
    await f.adapter.teacherSetGrade!(target, 'MTIz', { grade: 8, expectedGrade: null, expectedState: 'submitted', expectedAttachmentIds: ['-45'] }, async () => { journaled = true; });
    const work = await f.adapter.teacherSubmission!(target, 'MTIz');
    assert.equal(work.grade, 8);
  } finally { await f.close(); }
});
test('teacher grade waits for asynchronous persisted label before returning', async () => {
  let saved: number | null = null; let journaled = false;
  const f = await fixture(() => content({ grade: saved === null ? undefined : `${saved} out of 10` }) + gradeScript({ delay: 250 }));
  try {
    await f.page.exposeFunction('saveGrade', (value: string) => { assert.equal(journaled, true); saved = Number(value); });
    await f.adapter.teacherSetGrade!(target, 'MTIz', { grade: 8, expectedGrade: null, expectedState: 'submitted', expectedAttachmentIds: ['-45'] }, async () => { journaled = true; });
    assert.equal(journaled, true);
    assert.equal(saved, 8);
  } finally { await f.close(); }
});
test('teacher grade fails closed without a completed acknowledgement or stable persisted label', async () => {
  for (const options of [{ persist: false }, { rollback: true }, { marker: false }]) {
    let journaled = false;
    const f = await fixture(content({ grade: '7 out of 10' }) + gradeScript(options));
    try {
      (f.adapter as unknown as { teacher: { gradeSaveTimeoutMs: number } }).teacher.gradeSaveTimeoutMs = 300;
      await assert.rejects(f.adapter.teacherSetGrade!(target, 'MTIz', { grade: 8, expectedGrade: 7, expectedState: 'submitted', expectedAttachmentIds: ['-45'] }, async () => { journaled = true; }), { code: 'grade_persistence_timeout' });
      assert.equal(journaled, true);
    } finally { await f.close(); }
  }
});
test('teacher return selects only one student and journals before final confirmation', async () => {
  let returned = false; let journaled = false;
  const f = await fixture(() => content({ grade: '8 out of 10' }).replace('data-bucket="done"', `data-bucket="${returned ? 'returned' : 'done'}"`) + `<button onclick="document.querySelector('#confirm').hidden=false">Return work to 1 student</button><div id="confirm" role="dialog" hidden><h2>Return work to 1 student?</h2><p>Test Student 8 points out of a possible 10</p><button onclick="window.returnWork().then(()=>document.querySelector('#confirm').hidden=true)">Return</button></div>`);
  try {
    await f.page.exposeFunction('returnWork', async () => {
      assert.equal(journaled, true); returned = true;
      assert.equal(await f.page.locator('tr[data-student-id] input:checked').count(), 1);
    });
    await f.adapter.teacherReturn!(target, 'MTIz', { expectedGrade: 8, expectedState: 'submitted', expectedAttachmentIds: ['-45'] }, async () => { journaled = true; });
    assert.equal((await f.adapter.teacherSubmission!(target, 'MTIz')).state, 'returned');
  } finally { await f.close(); }
});
test('teacher creation journals before autosaving a draft and reads the new assignment by ID', async () => {
  let saved = false; let journaled = false;
  const f = await fixture(url => {
    if (url.endsWith('/details')) return `${identity}${navigation}<main role="main"><h1 class="fOvfyc">New task</h1><div class="nGi02b">Solve this</div><div class="CzuI5c"><div class="YVvGBb">10 points</div></div></main>`;
    return `${identity}${navigation}<button onclick="document.querySelector('#menu').hidden=false">Create</button><div id="menu" hidden><button role="menuitem" onclick="document.querySelector('#form').hidden=false">Assignment</button></div><div id="form" hidden><input aria-label="Title*" oninput="window.draftChanged()"><textarea aria-label="Instructions (optional)"></textarea><input role="combobox" aria-label="Maximum point value" value="100"><button onclick="window.publishWork().then(()=>{document.querySelector('#form').hidden=true;document.querySelector('#published').innerHTML=document.querySelector('#future').innerHTML})">Assign</button></div><ul id="published"></ul><template id="future"><li data-stream-item-id="stream-new"><button aria-expanded="true" aria-label="New task">New task</button><a aria-label="View instructions" href="${prefix}/c/course/a/new/details">View instructions</a></li></template>`;
  });
  try {
    await f.page.exposeFunction('draftChanged', () => assert.equal(journaled, true));
    await f.page.exposeFunction('publishWork', () => { assert.equal(journaled, true); saved = true; });
    const created = await f.adapter.teacherCreateAssignment!('course', { title: 'New task', text: 'Solve this', maxPoints: 10 }, async () => { journaled = true; });
    assert.equal(created.id, 'new'); assert.equal(created.maxPoints, 10); assert.equal(saved, true);
  } finally { await f.close(); }
});
test('teacher binary download uses the selected work attachment and a browser download', async () => {
  const f = await fixture(content());
  try {
    await f.page.context().route('https://drive.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<a role="button" download="answer.pdf" href="data:application/pdf;base64,JVBERi0xLjQKdGVzdCBmaXh0dXJl">Download</a>' }));
    const data = await f.adapter.teacherDownload!(target, 'MTIz', '-45');
    assert.equal(data.browserDownloadCompleted, true); assert.equal(data.filename, 'answer.pdf');
    assert.match(Buffer.from(data.bytes).toString(), /^%PDF-/);
  } finally { await f.close(); }
});

test('teacher native Slides export uses selected work, requested format and the authenticated browser download', async () => {
  const f = await fixture(content().replace('https://drive.google.com/file/d/file/view', 'https://docs.google.com/presentation/d/slides/edit').replaceAll('answer.pdf', 'Student presentation'));
  let requested = '';
  try {
    await f.page.context().route('https://docs.google.com/**', route => {
      requested = route.request().url();
      return route.fulfill({ contentType: 'application/pdf', headers: { 'content-disposition': 'attachment; filename="slides.pdf"' }, body: '%PDF-1.4\nsynthetic export' });
    });
    const data = await f.adapter.teacherDownload!(target, 'MTIz', '-45', 'pdf');
    assert.equal(requested, 'https://docs.google.com/presentation/d/slides/export/pdf');
    assert.equal(data.browserDownloadCompleted, true);
    assert.equal(data.filename, 'slides.pdf');
    assert.equal(f.page.context().pages().length, 1);
    await assert.rejects(f.adapter.teacherDownload!(target, 'MTIz', '-45', 'xlsx'), { code: 'unsupported_operation' });
  } finally { await f.close(); }
});

test('native export rejects Google sign-in and external redirects and closes its viewer', async () => {
  for (const destination of ['https://accounts.google.com/ServiceLogin', 'https://outside.example.test/collect']) {
    const f = await fixture(content().replace('https://drive.google.com/file/d/file/view', 'https://docs.google.com/document/d/doc/edit'));
    try {
      await f.page.context().route('https://docs.google.com/**', route => route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(destination)})</script>` }));
      await assert.rejects(f.adapter.teacherDownload!(target, 'MTIz', '-45'), { code: destination.includes('accounts.google.com') ? 'drive_login_required' : 'access_denied' });
      assert.equal(f.page.context().pages().length, 1);
    } finally { await f.close(); }
  }
});
test('teacher return clears previous multi-student selection before choosing the target', async () => {
  let journaled = false;
  const another = row('8 out of 10').replaceAll('123', '456').replaceAll('MTIz', 'NDU2').replaceAll('Test Student', 'Other Student');
  const html = content({ grade: '8 out of 10' }).replace('</tbody>', another + '</tbody>').replaceAll('type="checkbox"', 'type="checkbox" checked') + `<button onclick="document.querySelector('#confirm').hidden=false">Return work to 1 student</button><div id="confirm" role="dialog" hidden><h2>Return work to 1 student?</h2><p>Test Student 8 points out of a possible 10</p><button onclick="document.querySelector('#confirm').hidden=true">Return</button></div>`;
  const f = await fixture(html);
  try {
    await f.adapter.teacherReturn!(target, 'MTIz', { expectedGrade: 8, expectedState: 'submitted', expectedAttachmentIds: ['-45'] }, async () => { journaled = true; });
    assert.equal(journaled, true);
    assert.equal(await f.page.locator('tr[data-student-id="456"] input').isChecked(), false);
    assert.equal(await f.page.locator('tr[data-student-id="123"] input').isChecked(), true);
  } finally { await f.close(); }
});

test('teacher rejects incomplete attachment cards before journaling', async () => {
  const f = await fixture(content().replace(' data-attachment-id="-45"', '')); let journaled = false;
  try {
    await assert.rejects(f.adapter.teacherSetGrade!(target, 'MTIz', { grade: 8, expectedGrade: null, expectedState: 'submitted', expectedAttachmentIds: [] }, async () => { journaled = true; }), { code: 'attachment_metadata_unverified' });
    assert.equal(journaled, false);
  } finally { await f.close(); }
});
test('teacher ignores attachment cards outside the selected student panel', async () => {
  const f = await fixture(content() + '<div class="t2wIBc"><a title="other.pdf">Other work</a></div>');
  try { assert.equal((await f.adapter.teacherSubmission!(target, 'MTIz')).attachments.length, 1); }
  finally { await f.close(); }
});
test('teacher rejects a changed grade in the return confirmation', async () => {
  const f = await fixture(content({ grade: '8 out of 10' }) + `<button onclick="document.querySelector('#confirm').hidden=false">Return work to 1 student</button><div id="confirm" role="dialog" hidden><h2>Return work to 1 student?</h2><p>Test Student 9 points out of a possible 10</p><button>Return</button></div>`);
  let journaled = false;
  try {
    await assert.rejects(f.adapter.teacherReturn!(target, 'MTIz', { expectedGrade: 8, expectedState: 'submitted', expectedAttachmentIds: ['-45'] }, async () => { journaled = true; }), { code: 'return_confirmation_unverified' });
    assert.equal(journaled, false);
  } finally { await f.close(); }
});
test('teacher assignment list rejects ambiguous detail links', async () => {
  const html = identity + navigation + '<button>Create</button><li data-stream-item-id="one"><button aria-expanded="true">Task</button><a aria-label="View instructions" href="/u/2/c/course/a/one/details">Details</a><a aria-label="View instructions" href="/u/2/c/course/a/two/details">Details</a></li>';
  const f = await fixture(html);
  try { await assert.rejects(f.adapter.teacherAssignments!('course', 0, 20), { code: 'assignment_row_unverified' }); }
  finally { await f.close(); }
});

test('selected work ignores another student grade but list reads still reject unknown grades', async () => {
  const another = row('Unrecognized value').replaceAll('123', '456').replaceAll('MTIz', 'NDU2').replaceAll('Test Student', 'Other Student');
  const f = await fixture(content({ grade: '8 out of 10' }).replace('</tbody>', another + '</tbody>'));
  try {
    assert.equal((await f.adapter.teacherSubmission!(target, 'MTIz')).grade, 8);
    await assert.rejects(f.adapter.teacherSubmissions!(target, 0, 20), { code: 'grade_unrecognized' });
  } finally { await f.close(); }
});

test('teacher index skips a verified material and preserves row pagination', async () => {
  const material = '<li data-stream-item-id="material"><button aria-expanded="true">Material</button><a aria-label="View material" href="/u/2/c/course/m/material/details">Details</a></li>';
  const task = '<li data-stream-item-id="task"><button aria-expanded="true" aria-label="Task">Task</button><a aria-label="View instructions" href="/u/2/c/course/a/task/details">Details</a></li>';
  const f = await fixture(identity + navigation + '<button>Create</button>' + material + task);
  try {
    const first = await f.adapter.teacherAssignments!('course', 0, 1);
    assert.deepEqual(first.items, []); assert.equal(first.nextPage, '1');
    assert.equal((await f.adapter.teacherAssignments!('course', 1, 1)).items[0].id, 'task');
  } finally { await f.close(); }
});

test('teacher download identifies Drive sign-in redirects', async () => {
  const f = await fixture(content());
  try {
    await f.page.context().route('https://drive.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<script>location.replace("https://accounts.google.com/ServiceLogin")</script>' }));
    await f.page.context().route('https://accounts.google.com/**', route => route.fulfill({ body: '<h1>Sign in</h1>' }));
    await assert.rejects(f.adapter.teacherDownload!(target, 'MTIz', '-45'), { code: 'drive_login_required' });
    assert.equal(f.page.context().pages().length, 1);
  } finally { await f.close(); }
});
