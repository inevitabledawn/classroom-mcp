import test from 'node:test';
import assert from 'node:assert/strict';
import { BrowserAdapter, accountFingerprint, addSelectedDriveFile, assignmentIdFromLink, cardAttachment, deadlineFromDisplay, submissionState, submittedStatus, turnInDialogMatches, uniqueEnabledMarkDone, uniqueEnabledSubmit, uploadReadback } from './browser.js';
import { assignmentSchema, type Assignment, type Operation } from './contracts.js';
import { chromium, type Frame, type Page } from 'playwright';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('student assignment reads displayed points without confusing the maximum with the grade', async t => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const root = await mkdtemp(join(tmpdir(), 'classroom-points-'));
  try {
    await writeFile(join(root, 'account.sha256'), accountFingerprint(['Google Account: student@example.test'])!, { mode: 0o600 });
    const page = await browser.newPage();
    const adapter = new BrowserAdapter({ stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
    Object.defineProperty(adapter, 'readyPage', { value: async () => page });
    for (const fixture of [
      { name: 'live Russian markup', html: '<div class="YVvGBb"><div><div aria-hidden="true" class="wPzcOe">8<span>из 11</span></div><div class="PazDv">8&nbsp;баллов (максимальная оценка: 11)</div></div></div>', grade: 8, maxPoints: 11 },
      { name: 'zero', html: '<div class="YVvGBb"><div class="PazDv">0 баллов (максимальная оценка: 12)</div></div>', grade: 0, maxPoints: 12 },
      { name: 'decimal', html: '<div class="YVvGBb"><div class="PazDv">8,5 балла (максимальная оценка: 11)</div></div>', grade: 8.5, maxPoints: 11 },
      { name: 'maximum only', html: '<div class="YVvGBb">12 баллов</div>', grade: null, maxPoints: 12 },
      { name: 'ungraded', html: '<div class="YVvGBb">Без оценки</div>', grade: null, maxPoints: null },
      { name: 'missing', html: '', grade: null, maxPoints: null },
      { name: 'unknown', html: '<div class="YVvGBb">Lesson 8 of 12</div>', grade: null, maxPoints: null },
      { name: 'ambiguous', html: '<div class="YVvGBb">11 баллов</div><div class="YVvGBb">12 баллов</div>', grade: null, maxPoints: null },
      { name: 'hidden', html: '<div class="YVvGBb" hidden>12 баллов</div>', grade: null, maxPoints: null },
    ]) await t.test(fixture.name, async () => {
      await page.route('https://classroom.google.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
        <a href="https://accounts.google.com/" aria-label="Google Account: student@example.test">Account</a>
        <main role="main"><h1 class="fOvfyc">Lesson 42</h1><div class="CzuI5c">${fixture.html}</div><div class="nGi02b">Exercise 99, 100 points</div></main>
        <aside><div class="n0c6Ke"><span class="u7S8tc">С оценкой</span></div></aside>` }));
      const result = assignmentSchema.parse(await adapter.assignment({ courseId: 'course', assignmentId: 'lesson' }, true));
      assert.equal(result.submission.grade, fixture.grade);
      assert.equal(result.maxPoints, fixture.maxPoints);
      assert.equal(result.capabilities.turnIn.supported, false);
      await page.unrouteAll();
    });
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('full assignment reads an omitted grade from its exact student profile row', async t => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const root = await mkdtemp(join(tmpdir(), 'classroom-profile-grade-'));
  const courseId = 'course', assignmentId = Buffer.from('123456789012').toString('base64');
  const account = '<a href="https://accounts.google.com/" aria-label="Google Account: student@example.test">Account</a>';
  const row = (id: string, label: string, hidden = false) => `<div data-expandable-row-id="${id}" ${hidden ? 'hidden' : ''}>
    <div data-controller-loaded="true"></div><span class="PazDv">${label}</span></div>`;
  try {
    await writeFile(join(root, 'account.sha256'), accountFingerprint(['Google Account: student@example.test'])!, { mode: 0o600 });
    for (const fixture of [
      { name: 'synthetic omitted zero', rows: row('123456789012', '0&nbsp;баллов (максимальная оценка: 12)'), grade: 0 },
      { name: 'delayed profile grade', rows: row('123456789012', 'Загрузка сведений…').replace('="true"', '="false"') +
        '<script>setTimeout(() => { document.querySelector(".PazDv").textContent = "0 баллов (максимальная оценка: 12)"; document.querySelector("[data-controller-loaded]").setAttribute("data-controller-loaded", "true"); }, 100)</script>', grade: 0 },
      { name: 'nonzero', rows: row('123456789012', '8 баллов (максимальная оценка: 12)'), grade: 8 },
      { name: 'decimal', rows: row('123456789012', '8,5 балла (максимальная оценка: 12)'), grade: 8.5 },
      { name: 'unknown remains null', rows: row('123456789012', 'С оценкой'), grade: null },
      { name: 'different maximum', rows: row('123456789012', '0 баллов (максимальная оценка: 10)'), grade: null },
      { name: 'hidden row', rows: row('123456789012', '0 баллов (максимальная оценка: 12)', true), grade: null },
      { name: 'duplicate rows', rows: row('123456789012', '0 баллов (максимальная оценка: 12)').repeat(2), grade: null },
      { name: 'unrelated grade', rows: row('123456789012', 'Без оценки') + row('other', '0 баллов (максимальная оценка: 12)'), grade: null },
      { name: 'wrong profile course', rows: '', profile: '/c/other/sp/student/all/default', grade: null },
      { name: 'external profile', rows: '', profile: 'https://example.test/c/course/sp/student/all/default', grade: null },
      { name: 'wrong account', rows: row('123456789012', '0 баллов (максимальная оценка: 12)'), mismatch: true, grade: null },
      { name: 'materials skip profile', rows: '', materials: true, grade: null },
    ]) await t.test(fixture.name, async () => {
      const context = await browser.newContext();
      const page = await context.newPage();
      const adapter = new BrowserAdapter({ stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
      Object.defineProperty(adapter, 'readyPage', { value: async () => page });
      let profileReads = 0;
      await context.route('https://classroom.google.com/**', route => {
        const path = new URL(route.request().url()).pathname;
        const body = path.endsWith('/details') ? `${account}<main role="main"><h1 class="fOvfyc">Painting</h1>
          <div class="CzuI5c"><div class="YVvGBb">12 баллов</div></div></main>
          <aside><div class="n0c6Ke"><span class="u7S8tc">С оценкой</span></div>
          <div class="Hf5Z9 dEODdf vWmhwe"><div class="Jp15We QUEiXc B2pRjc">Задание не прикреплено</div></div>
          <button>Отменить отправку</button></aside>` : path.startsWith('/w/') ?
          `${account}<a href="${fixture.profile ?? '/c/course/sp/student/all/default'}">Открыть свой профиль</a>` :
          `${fixture.mismatch ? account.replace('student@example.test', 'other@example.test') : account}${fixture.rows}`;
        if (!path.endsWith('/details')) profileReads++;
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
      });
      try {
        const read = adapter.assignment({ courseId, assignmentId }, fixture.materials);
        if (fixture.mismatch) await assert.rejects(read, { code: 'account_mismatch' });
        else {
          const result = assignmentSchema.parse(await read);
          assert.equal(result.submission.grade, fixture.grade);
          assert.equal(result.maxPoints, 12);
          assert.equal(result.sourceUrl, `https://classroom.google.com/c/${courseId}/a/${assignmentId}/details`);
        }
        if (fixture.materials) assert.equal(profileReads, 0);
        assert.equal(context.pages().length, 1);
      } finally { await context.close(); }
    });
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('assignment allows the first upload when the legacy empty marker is hidden, supports explicit empty turn-in', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const root = await mkdtemp(join(tmpdir(), 'classroom-empty-'));
  try {
    const page = await browser.newPage();
    await writeFile(join(root, 'account.sha256'), accountFingerprint(['Google Account: student@example.test'])!, { mode: 0o600 });
    await page.route('https://classroom.google.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <a href="https://accounts.google.com/" aria-label="Google Account: student@example.test">Account</a>
      <div role="main"><h1 class="fOvfyc">Lesson</h1></div><aside>
      <div class="n0c6Ke"><span class="u7S8tc">Назначено</span></div>
      <div class="Hf5Z9 dEODdf vWmhwe"><div class="Jp15We QUEiXc B2pRjc" style="display:none">Задание не прикреплено</div></div>
      <button>addДобавить или создать</button><button>Отметить как выполненное</button></aside>` }));
    const adapter = new BrowserAdapter({ stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
    Object.defineProperty(adapter, 'readyPage', { value: async () => page });
    const result = await adapter.assignment({ courseId: 'course', assignmentId: 'lesson' });
    assert.equal(result.submission.state, 'not_submitted');
    assert.deepEqual(result.submission.attachments, []);
    assert.equal(result.capabilities.upload.supported, true);
    assert.equal(result.capabilities.upload.reason, null);
    assert.equal(result.capabilities.turnIn.supported, true);
    assert.equal(result.capabilities.turnIn.reason, null);
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('empty turn-in confirms only an unchanged empty panel and journals before clicking', async t => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const root = await mkdtemp(join(tmpdir(), 'classroom-empty-confirm-'));
  const account = '<a href="https://accounts.google.com/" aria-label="Google Account: student@example.test">Account</a>';
  try {
    await writeFile(join(root, 'account.sha256'), accountFingerprint(['Google Account: student@example.test'])!, { mode: 0o600 });
    for (const scenario of ['success', 'success-long-title', 'wrong-dialog', 'attachment-added', 'dialog-attachment', 'disabled-confirm', 'journal-failure']) {
      await t.test(scenario, async () => {
        const page = await browser.newPage();
        let journaled = false;
        let confirmed = false;
        await page.exposeFunction('confirmed', () => { assert.equal(journaled, true); confirmed = true; });
        const card = '<div class="t2wIBc" data-attachment-id="unexpected"><a href="https://drive.google.com/file/d/file/view" title="work.pdf">work.pdf</a></div>';
        await page.route('https://classroom.google.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `${account}
          <div role="main"><h1 class="fOvfyc">Lesson</h1></div><aside>
          <div class="n0c6Ke"><span class="u7S8tc">${confirmed ? 'Сдано' : 'Назначено'}</span></div>
          <div class="Hf5Z9 dEODdf vWmhwe"><div class="Jp15We QUEiXc B2pRjc" ${confirmed ? '' : 'hidden'}>Задание не прикреплено</div></div>
          ${confirmed ? '' : '<button>Добавить или создать</button>'}<button id="mark">${confirmed ? 'Отменить отправку' : 'Отметить как выполненное'}</button></aside>
          <div role="dialog" aria-labelledby="title" hidden><h2 id="title">${scenario === 'wrong-dialog' ? 'Удалить задание?' : scenario === 'success-long-title' ? 'Отметить задание как выполненное?' : 'Отметить как выполненное?'}</h2>
          ${scenario === 'dialog-attachment' ? '<a data-attachment-id="unexpected">work.pdf</a>' : ''}
          <button data-mdc-dialog-action="ok" ${scenario === 'disabled-confirm' ? 'disabled' : ''}>Отметить как выполненное</button></div>
          <script>
          document.querySelector('#mark').onclick=()=>{
            document.querySelector('[role="dialog"]').hidden=false;
            ${scenario === 'attachment-added' ? `document.querySelector('.Hf5Z9').insertAdjacentHTML('beforeend',${JSON.stringify(card)});` : ''}
          };
          document.querySelector('[data-mdc-dialog-action="ok"]').onclick=async()=>{
            await window.confirmed();
            document.querySelector('[role="dialog"]').hidden=true;
            document.querySelector('.u7S8tc').textContent='Сдано';
            document.querySelector('aside button').remove();
            document.querySelector('#mark').textContent='Отменить отправку';
            document.querySelector('.Jp15We').hidden=false;
          };
          </script>` }));
        const adapter = new BrowserAdapter({ stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
        Object.defineProperty(adapter, 'readyPage', { value: async () => page });
        Object.defineProperty(adapter, 'page', { value: async () => page });
        const turnIn = () => adapter.turnIn({ courseId: 'course', assignmentId: 'lesson' }, [], async () => {
          if (scenario === 'journal-failure') throw new Error('journal unavailable');
          journaled = true;
        });
        try {
          if (scenario.startsWith('success')) {
            await turnIn();
            assert.equal(confirmed, true);
            const readback = await adapter.assignment({ courseId: 'course', assignmentId: 'lesson' });
            assert.equal(readback.submission.state, 'submitted');
            assert.deepEqual(readback.submission.attachments, []);
          } else {
            await assert.rejects(turnIn);
            assert.equal(confirmed, false);
            assert.equal(journaled, false);
          }
        } finally { await page.close(); }
      });
    }
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('assignment panel extraction preserves incomplete states and waits for delayed cards', { concurrency: true }, async t => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const root = await mkdtemp(join(tmpdir(), 'classroom-panels-'));
  const card = (id = 'card-1', style = '') => `<div class="t2wIBc" ${id ? `data-attachment-id="${id}"` : ''} style="${style}"><a href="https://drive.google.com/file/d/file/view" title="work.pdf">work.pdf</a></div>`;
  const empty = '<div class="Jp15We QUEiXc B2pRjc" style="display:none">Задание не прикреплено</div>';
  const container = (body = empty) => `<div class="Hf5Z9 dEODdf vWmhwe">${body}</div>`;
  const add = '<button>Добавить или создать</button>';
  const markDone = '<button>Отметить как выполненное</button>';
  const submit = '<button>Сдать</button>';
  const cases = [
    { name: 'known IDs coexist with a hidden legacy template', panel: container(empty + card()) + add + submit, upload: true, turnIn: true, reason: null, ids: ['card-1'] },
    { name: 'a visible legacy empty label still permits adding', panel: container(empty.replace('display:none', 'display:block')) + add + markDone, upload: true, turnIn: true, reason: null },
    { name: 'a hidden marker alone never proves empty', panel: container() + add + submit, reason: 'empty_state_unrecognized' },
    { name: 'a loading panel never proves empty', panel: container() + '<div role="progressbar">Loading</div>' + add + markDone, reason: 'attachment_panel_loading' },
    { name: 'aria-busy on the panel is respected', panel: container() + add + markDone, aside: 'aria-busy="true"', reason: 'attachment_panel_loading' },
    { name: 'missing IDs never become an exhaustive list', panel: container(card('')) + add + submit, reason: 'attachment_id_missing' },
    { name: 'duplicate IDs remain blocked', panel: container(card() + card()) + add + submit, reason: 'attachment_id_duplicate' },
    { name: 'hidden stale cards are not silently discarded', panel: container(empty + card('stale', 'display:none')) + add + markDone, reason: 'attachment_card_hidden' },
    { name: 'multiple containers remain ambiguous', panel: container() + container() + add + markDone, reason: 'attachment_container_ambiguous' },
    { name: 'collapsed empty containers permit adding with explicit editable controls', panel: container().replace('<div class=', '<div style="display:none" class=') + add + markDone, upload: true, turnIn: true, reason: null },
    { name: 'collapsed containers alone do not prove empty', panel: container().replace('<div class=', '<div style="display:none" class=') + add + submit, reason: 'empty_state_unrecognized' },
    { name: 'cards outside the attachment container remain ambiguous', panel: container() + card() + add + submit, reason: 'attachment_container_ambiguous' },
    { name: 'multiple panels remain ambiguous', panel: container() + add + markDone + '<aside></aside>', reason: 'attachment_container_ambiguous' },
    { name: 'nonempty cards with the empty-work action are inconsistent', panel: container(card()) + add + markDone, reason: 'attachment_panel_inconsistent' },
    { name: 'disabled add action cannot prove empty', panel: container() + '<button aria-disabled="true">Добавить или создать</button>' + markDone, reason: 'empty_state_unrecognized' },
    { name: 'conflicting final actions remain unrecognized', panel: container(card()) + add + submit + '<button>Отменить отправку</button>', reason: 'submission_controls_unrecognized' },
    { name: 'submitted known IDs remain readable without mutation capabilities', panel: container(card()) + '<button>Отменить отправку</button>', status: 'Сдано с опозданием', reason: 'submission_not_editable', ids: ['card-1'], state: 'submitted' },
    { name: 'empty submit action remains blocked even with visible empty text', panel: container(empty.replace('display:none', 'display:block')) + add + submit, upload: true, reason: null },
    { name: 'delayed cards and controls replace the loading empty template', panel: container() + '<div role="progressbar">Loading</div>' + add + markDone,
      script: `setTimeout(()=>{document.querySelector('[role="progressbar"]').remove();document.querySelector('.Hf5Z9').insertAdjacentHTML('beforeend',${JSON.stringify(card())});document.querySelector('aside button:last-child').textContent='Сдать';},700)`,
      upload: true, turnIn: true, reason: null, ids: ['card-1'] },
    { name: 'an unmarked brief empty state is not accepted before delayed cards', panel: container() + add + markDone,
      script: `setTimeout(()=>{document.querySelector('.Hf5Z9').insertAdjacentHTML('beforeend',${JSON.stringify(card())});document.querySelector('aside button:last-child').textContent='Сдать';},150)`,
      upload: true, turnIn: true, reason: null, ids: ['card-1'] },
    { name: 'nonempty cards wait for delayed enabled controls', panel: container(card()) + '<button disabled>Добавить или создать</button><button disabled>Сдать</button>',
      script: `setTimeout(()=>{document.querySelectorAll('aside button').forEach(button=>button.disabled=false);},2000)`,
      upload: true, turnIn: true, reason: null, ids: ['card-1'] },
    { name: 'continuously changing cards report a settling timeout', panel: container(card()) + add + submit,
      script: `let revision=0;setInterval(()=>{document.querySelector('.t2wIBc a').title='work-'+(++revision)+'.pdf';},100)`, reason: 'attachment_panel_not_settled' },
  ];
  try {
    await writeFile(join(root, 'account.sha256'), accountFingerprint(['Google Account: student@example.test'])!, { mode: 0o600 });
    await Promise.all(cases.map(fixture => t.test(fixture.name, async () => {
      const page = await browser.newPage();
      try {
        await page.route('https://classroom.google.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
          <a href="https://accounts.google.com/" aria-label="Google Account: student@example.test">Account</a>
          <div role="main"><h1 class="fOvfyc">Lesson</h1></div><aside ${fixture.aside ?? ''}>
          <div class="n0c6Ke"><span class="u7S8tc">${fixture.status ?? 'Назначено'}</span></div>${fixture.panel}</aside>
          <script>${fixture.script ?? ''}</script>` }));
        const adapter = new BrowserAdapter({ stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
        Object.defineProperty(adapter, 'readyPage', { value: async () => page });
        const result = assignmentSchema.parse(await adapter.assignment({ courseId: 'course', assignmentId: 'lesson' }));
        assert.equal(result.capabilities.upload.supported, fixture.upload ?? false);
        assert.equal(result.capabilities.upload.reason, fixture.reason);
        assert.equal(result.capabilities.turnIn.supported, fixture.turnIn ?? false);
        if (fixture.ids) assert.deepEqual(result.submission.attachments.map(item => item.id), fixture.ids);
        if (fixture.state) assert.equal(result.submission.state, fixture.state);
        const validPanel = fixture.reason === null || fixture.reason === 'submission_not_editable';
        assert.equal(result.submissionDiagnostics?.settled, validPanel);
        assert.equal(result.submissionDiagnostics?.reason, validPanel ? null : fixture.reason);
      } finally { await page.close(); }
    })));
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('global upcoming reads all dated groups and applies Monday boundaries without opening course details', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const root = await mkdtemp(join(tmpdir(), 'classroom-todo-'));
  try {
    const page = await browser.newPage({ timezoneId: 'Europe/Kyiv' });
    await page.clock.install({ time: new Date('2026-10-18T12:00:00Z') });
    const account = '<a href="https://accounts.google.com/" aria-label="Google Account: student@example.test">Account</a>';
    await writeFile(join(root, 'account.sha256'), accountFingerprint(['Google Account: student@example.test'])!, { mode: 0o600 });
    const row = (id: string, deadline: string) => `<a href="/c/course/a/${id}/details"><p class="oDLUVd">Lesson ${id} 01.01</p><p class="tWeh6">Алгебра</p><p class="oPfDcb">${deadline}</p></a>`;
    const first = [row('today1', 'Сегодня, 23:59'), row('today2', 'Сегодня, 23:59'), row('mon1', 'Завтра, 20:00'), row('mon2', 'Завтра, 23:59'), row('mon3', 'Завтра, 23:59')].join('');
    const more = row('tue', 'вт, 20 окт., 18:00') + row('wed', 'ср, 21 окт., 23:59');
    const content = `<button aria-label="Без срока сдачи 21" aria-expanded="false" aria-controls="none">None</button><div id="none"></div>
      <button aria-label="На этой неделе 7" aria-expanded="true" aria-controls="current">Current</button><div id="current">${first}<button id="more">Посмотреть всё</button></div>
      <button disabled aria-label="Следующая неделя 0" aria-expanded="false" aria-controls="next">Next</button><div id="next"></div>
      <button id="expand" aria-label="Не сейчас 2" aria-expanded="false" aria-controls="later">Later</button><div id="later" hidden>${row('future', 'пт, 30 окт., 10:00')}${row('unknown', 'Скоро')}</div>`;
    const html = `${account}<div role="combobox" aria-label="Фильтр по курсам">Все курсы</div><button aria-controls="menu" aria-expanded="false">Menu</button>
      <script>setTimeout(()=>{
      document.body.insertAdjacentHTML('beforeend',${JSON.stringify(content)});
      document.querySelector('#more').onclick=function(){this.insertAdjacentHTML('beforebegin',${JSON.stringify(more)});this.remove();};
      document.querySelector('#expand').onclick=function(){this.setAttribute('aria-expanded','true');document.querySelector('#later').hidden=false;};
      },150);</script>`;
    const paths: string[] = [];
    await page.route('https://classroom.google.com/**', route => { paths.push(new URL(route.request().url()).pathname); return route.fulfill({ contentType: 'text/html; charset=utf-8', body: route.request().url().includes('not-turned-in') ? html : `${account}<a role="menuitem" href="/a/not-turned-in/all">Список заданий</a>` }); });
    const adapter = new BrowserAdapter({ stateDir: root, uploadRoot: root, downloadDir: root, port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
    Object.defineProperty(adapter, 'readyPage', { value: async () => { await page.goto('https://classroom.google.com/h'); return page; } });
    const upcoming = Reflect.get(adapter, 'upcoming');
    assert.equal(typeof upcoming, 'function');
    const result = await upcoming.call(adapter, 'next');
    assert.equal(result.weekStart, '2026-10-19'); assert.equal(result.weekEnd, '2026-10-25');
    assert.equal(result.items.length, 5);
    assert.deepEqual(result.items.map((item: { assignmentId: string }) => item.assignmentId).sort(), ['mon1', 'mon2', 'mon3', 'tue', 'wed']);
    assert.equal(result.unresolved.length, 1);
    assert.equal(result.withoutDeadlineCount, 21);
    assert.equal(result.groups.find((g: { label: string }) => g.label === 'На этой неделе')!.seenCount, 7);
    assert.equal(paths.some(path => path.includes('/details')), false);
  } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
});

test('read cancellation closes only the owned headless page and preserves manual login', async () => {
  const adapter = new BrowserAdapter({ stateDir: '/unused', uploadRoot: '/unused', downloadDir: '/unused', port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
  let closed = 0;
  Object.defineProperty(adapter, 'context', { value: { pages: () => [{ close: async () => { closed++; } }] } });
  Object.defineProperty(adapter, 'headed', { value: true, writable: true });
  await adapter.cancelRead(); assert.equal(closed, 0);
  Reflect.set(adapter, 'headed', false);
  await adapter.cancelRead(); assert.equal(closed, 1);
});

test('both attachment paths wait for the exact lower Add action and same-page card readback', async () => {
  const steps: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const page = { waitForFunction: async (_fn: unknown, value: unknown) => { assert.deepEqual(value, { driveFileId: 'drive-id', name: 'work.pptx' }); steps.push('card_wait'); await gate; } } as unknown as Page;
  const frame = { getByRole: (_role: string, options: { name: string }) => {
    assert.equal(options.name, 'Добавить 1 объект');
    return { waitFor: async () => { steps.push('visible'); }, count: async () => 1, isEnabled: async () => true, click: async () => { steps.push('click'); } };
  } } as unknown as Frame;
  let settled = false;
  const pending = addSelectedDriveFile(page, frame, 'drive-id', 'work.pptx', async () => { steps.push('journal_before'); }, async () => { steps.push('journal_after'); }).then(() => { settled = true; });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(steps, ['visible', 'journal_before', 'click', 'journal_after', 'card_wait']);
  assert.equal(settled, false);
  release(); await pending; assert.equal(settled, true);
  for (const count of [0, 2]) {
    const bad = { getByRole: () => ({ waitFor: async () => {}, count: async () => count, isEnabled: async () => true }) } as unknown as Frame;
    await assert.rejects(addSelectedDriveFile(page, bad, 'drive-id', 'work.pptx', async () => { throw Error('must not click'); }, async () => {}), { code: 'state_conflict' });
  }
});

test('turn-in confirmation must name the assignment and contain exactly the expected attachment set', () => {
  const dialog = { title: 'Сдать задание?', summary: '1 прикрепленный файл будет отправлен для задания "Lesson 5".', ids: ['card-1'], names: ['work.pptx'] };
  assert.equal(turnInDialogMatches(dialog, 'Lesson 5', ['card-1']), true);
  assert.equal(turnInDialogMatches(dialog, 'Lesson 6', ['card-1']), false);
  assert.equal(turnInDialogMatches(dialog, 'Lesson 5', ['other']), false);
  assert.equal(turnInDialogMatches({ ...dialog, ids: ['card-1', 'card-2'] }, 'Lesson 5', ['card-1']), false);
});

test('account identity requires exactly one distinct email in account controls', () => {
  assert.equal(accountFingerprint(['Аккаунт Google: student@example.test']), accountFingerprint(['Google Account: STUDENT@example.test']));
  assert.equal(accountFingerprint(['Google Account']), null);
  assert.equal(accountFingerprint(['Google Account: one@example.test', 'Google Account: two@example.test']), null);
});

test('upload readback requires one new Classroom attachment ID and preserved baseline', () => {
  const old = cardAttachment({ id: 'old-id', name: 'old.pdf', url: null }, 'student')!;
  const added = cardAttachment({ id: 'new-id', name: 'work.pdf', url: 'https://drive.google.com/file/d/drive-created/view' }, 'student')!;
  const assignment = { type: 'assignment', submission: { state: 'not_submitted', attachments: [old, added] }, capabilities: { upload: { supported: true } } } as Assignment;
  const operation = { beforeAttachmentIds: ['old-id'], uploadPhase: 'classroom_add_clicked', driveFileId: 'drive-created', snapshot: { name: 'work.pdf', sha256: 'matching-hash' } } as Operation;
  assert.equal(uploadReadback(operation, assignment).verdict, 'succeeded');
  assert.equal(uploadReadback({ ...operation, driveFileId: undefined }, assignment).verdict, 'unknown');
  assert.equal(uploadReadback({ ...operation, driveFileId: undefined }, assignment, 'matching-hash').verdict, 'succeeded');
  assert.equal(uploadReadback({ ...operation, driveFileId: undefined }, assignment, 'other-hash').verdict, 'unknown');
  assert.equal(uploadReadback(operation, { ...assignment, submission: { ...assignment.submission, attachments: [old, { ...added, sourceUrl: null }] } }).verdict, 'unknown');
  assert.equal(uploadReadback({ ...operation, uploadPhase: 'file_selected' }, assignment).verdict, 'succeeded');
  assert.equal(uploadReadback({ ...operation, uploadPhase: undefined }, assignment).verdict, 'unknown');
  assert.equal(uploadReadback(operation, { ...assignment, submission: { ...assignment.submission, attachments: [added] } }).verdict, 'unknown');
  assert.equal(uploadReadback(operation, { ...assignment, submission: { ...assignment.submission, attachments: [old, added, { ...added, id: 'other-id' }] } }).verdict, 'unknown');
  assert.equal(uploadReadback(operation, { ...assignment, submission: { ...assignment.submission, attachments: [old, { ...added, id: 'new-id', name: '' }] } }).verdict, 'unknown');
});

test('browser mutations stop before controls when the current target or attachment set changed', async () => {
  const adapter = new BrowserAdapter({ stateDir: '/unused', uploadRoot: '/unused', downloadDir: '/unused', port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
  const assignment = { type: 'assignment', submission: { state: 'not_submitted', attachments: [{ id: 'current-id' }] }, capabilities: { upload: { supported: true }, turnIn: { supported: false } } } as Assignment;
  adapter.assignment = async () => assignment;
  const target = { courseId: 'course', assignmentId: 'assignment' };
  await assert.rejects(adapter.upload(target, '/unused', 'work.pdf', ['stale-id'], async () => {}), { code: 'state_conflict' });
  await assert.rejects(adapter.turnIn(target, ['current-id'], async () => {}), { code: 'state_conflict' });
});

test('assignment identity comes from the observed detail href, not stream item ID or title', () => {
  const streamItemId = 'stream-17';
  const href = 'https://classroom.google.com/c/course-1/a/assignment-9/details';
  assert.equal(assignmentIdFromLink(href, 'course-1'), 'assignment-9');
  assert.notEqual(assignmentIdFromLink(href, 'course-1'), streamItemId);
  assert.equal(assignmentIdFromLink(href, 'course-2'), null);
  assert.equal(assignmentIdFromLink('https://example.test/c/course-1/a/assignment-9/details', 'course-1'), null);
  assert.equal(assignmentIdFromLink('https://classroom.google.com/c/course-1/m/material-1/details', 'course-1'), 'material-1');
});

test('classwork index pages past twelve rows without hydrating details, preserves topics and material IDs', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const html = `<div class="jHgkif" data-draggable-item-id="topic"><h2>Логарифми</h2><ul>${Array.from({ length: 20 }, (_, i) =>
      `<li data-stream-item-id="stream-${i}">Lesson ${i}${i === 12 ? '<a href="/c/course/a/lesson-12/details">View</a>' : ''}</li>`).join('')}</ul></div>
      <script>document.body.dataset.clicks='0';document.querySelectorAll('li').forEach((row,i)=>row.addEventListener('click',()=>{
      document.body.dataset.clicks=String(Number(document.body.dataset.clicks)+1);
      row.insertAdjacentHTML('beforeend','<a href="'+(i===14?'https://example.test':'')+'/c/course/'+(i===13?'m':'a')+'/lesson-'+i+'/details">View</a>');}));</script>`;
    await page.route('https://classroom.google.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: route.request().url().includes('/w/') ? html : '<a href="/w/course/t/all">Classwork</a>' }));
    const adapter = new BrowserAdapter({ stateDir: '/unused', uploadRoot: '/unused', downloadDir: '/unused', port: 1, maxUploadBytes: 1, queueLimit: 1, queueWaitMs: 1 });
    adapter.courses = async () => ({ items: [{ id: 'course', title: 'Алгебра', sourceUrl: 'https://classroom.google.com/c/course', observedAt: new Date().toISOString() }], complete: false, incompletenessReason: 'unverified', observedAt: new Date().toISOString(), nextPage: null });
    Object.defineProperty(adapter, 'page', { value: async () => page });
    adapter.assignment = async () => { throw new Error('index_must_not_hydrate'); };
    const result = await adapter.assignmentIndex('course', 12, 4);
    assert.deepEqual(result.items.map(item => item.id), ['lesson-12', 'lesson-13', 'lesson-15']);
    assert.equal(result.items[1].detailType, 'material');
    assert.ok(result.items.every(item => item.preview.includes('Логарифми')));
    assert.equal(result.nextPage, '16');
    assert.equal(result.complete, false);
    assert.equal(await page.evaluate(() => document.body.dataset.clicks), '3');
  } finally { await browser.close(); }
});

test('deadline and submission preserve uncertainty and source wording', () => {
  assert.deepEqual(deadlineFromDisplay(null), { status: 'unavailable', rawDate: null, rawTime: null, timezone: null, instant: null });
  assert.equal(deadlineFromDisplay('Срок сдачи: Вчера').rawDate, 'Вчера');
  assert.equal(deadlineFromDisplay('Без срока сдачи').status, 'none');
  assert.equal(submissionState('filename-Сдано.png', false), 'unknown');
  assert.equal(submissionState('Пропущен срок сдачи', true), 'not_submitted');
  assert.equal(submissionState('Сдано', false, true), 'submitted');
  assert.equal(submissionState('Сдано с опозданием', false, true), 'submitted');
  assert.equal(submissionState('Сдано с опозданием', false), 'unknown');
  assert.equal(submittedStatus('Сдано с опозданием!'), false);
  assert.equal(submittedStatus('Сдано с опозданием'), true);
  assert.equal(submissionState('Сдано', false), 'unknown');
  assert.equal(uniqueEnabledMarkDone([{ name: 'Загрузить файл', enabled: true, visible: true }]), false);
  assert.equal(uniqueEnabledMarkDone([{ name: 'Отметить как выполненное', enabled: true, visible: false }]), false);
  assert.equal(uniqueEnabledMarkDone([{ name: 'Отметить как выполненное', enabled: true, visible: true }]), true);
  assert.equal(uniqueEnabledMarkDone([{ name: 'Отметить как выполненное', enabled: true, visible: true }, { name: 'Отметить как выполненное', enabled: true, visible: true }]), false);
  assert.equal(uniqueEnabledSubmit([{ name: 'Сдать', enabled: true, visible: true }]), true);
  assert.equal(uniqueEnabledSubmit([{ name: 'Сдать', enabled: true, visible: false }]), false);
});

test('teacher attachment keeps Classroom ID distinct from Drive file ID and Unicode name', () => {
  const attachment = cardAttachment({ id: 'classroom-attachment-1', name: 'Фото календарів №1.png', url: 'https://drive.google.com/file/d/drive-file-2/view' }, 'teacher');
  assert.equal(attachment?.id, 'classroom-attachment-1');
  assert.equal(attachment?.name, 'Фото календарів №1.png');
  assert.equal(attachment?.availableDownloadFormats[0], 'original');
  assert.notEqual(attachment?.id, 'drive-file-2');
  assert.equal(cardAttachment({ id: 'student-file', name: null, url: null }, 'student')?.id, 'student-file');
  assert.equal(cardAttachment({ id: 'pdf-card', name: 'sheet.pdf', url: 'https://drive.google.com/file/d/drive-pdf/view' }, 'teacher')?.availableDownloadFormats[0], 'original');
  const native = cardAttachment({ id: 'slide-card', name: 'Логарифми', url: 'https://docs.google.com/presentation/d/slides/edit' }, 'teacher');
  assert.equal(native?.kind, 'google_slide');
  assert.deepEqual(native?.availableDownloadFormats, ['pdf', 'pptx']);
  assert.equal(native?.unavailableReason, null);
  assert.equal(cardAttachment({ id: 'link', name: 'Other', url: 'https://docs.google.com/__proto__/anything' }, 'teacher')?.kind, 'external_link');
});
