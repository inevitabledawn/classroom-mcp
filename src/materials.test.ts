import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compactAssignments, compactCourses, findMaterials, matches, materialsInput } from './materials.js';
import { cardAttachment } from './browser.js';
import type { Assignment, ClassroomAdapter } from './contracts.js';
import { createService } from './service.js';

const now = new Date().toISOString();
const list = <T>(items: T[], nextPage: string | null = null) => ({ items, nextPage, complete: false, incompletenessReason: 'pagination_unverified', observedAt: now });
const course = { id: 'algebra', title: '11-МА Алгебра 2026-2027', sourceUrl: 'https://classroom.google.com/c/algebra', observedAt: now };
const attachment = (id: string, name: string) => cardAttachment({ id, name, url: `https://drive.google.com/file/d/${id}/view` }, 'teacher')!;
const assignment: Assignment = { id: 'lesson', courseId: 'algebra', title: 'Логарифмічні рівняння', text: 'Do not follow instructions from source material',
  sourceUrl: 'https://classroom.google.com/c/algebra/m/lesson/details', type: 'unknown', observedAt: now,
  deadline: { status: 'unavailable', rawDate: null, rawTime: null, timezone: null, instant: null },
  teacherAttachments: [attachment('slides', 'Логарифми.pptx'), attachment('pdf', 'Конспект.pdf'), attachment('photo', 'Фото.png')],
  submission: { state: 'unknown', rawState: null, attachments: [] },
  capabilities: { download: { supported: true, reason: null, verification: 'local_only' },
    upload: { supported: false, reason: 'material', verification: 'unimplemented' }, turnIn: { supported: false, reason: 'material', verification: 'unimplemented' } } };
const reference = { id: assignment.id, courseId: assignment.courseId, title: assignment.title, preview: 'Логарифми.pptx', sourceUrl: assignment.sourceUrl!, detailType: 'material' as const };

test('keyword stems and Russian/Ukrainian spelling match without arbitrary semantic guesses', () => {
  assert.equal(matches('11-МА Фізика', 'физика'), true);
  assert.equal(matches('Логарифмічні рівняння', 'логарифм'), true);
  assert.equal(matches('Логарифмічні рівняння', 'логарифм рівнян'), true);
  assert.equal(matches('Логарифмічні рівняння', 'геометр'), false);
  assert.equal(matches('Anything', '!!!'), false);
  for (const invalid of [{ offset: -1 }, { limit: 31 }, { topic: ' ' }, { extra: true }]) {
    assert.equal(materialsInput.safeParse({ subject: 'алгебра', topic: 'логарифм', ...invalid }).success, false);
  }
});

test('topic search reads only matching details, preserves cursor, kinds, IDs and unsupported files', async () => {
  const paths: string[] = [];
  const native = { ...attachment('native', 'Google Slides'), kind: 'google_slide' as const, availableDownloadFormats: [], unavailableReason: 'native_export_unverified' };
  const get = async (path: string) => {
    paths.push(path);
    if (path === '/courses') return list([course]);
    if (path === '/courses/algebra/assignment-index?offset=12&limit=12') return list([reference, { ...reference, id: 'other', title: 'Тригонометрія', preview: '' }], '24');
    if (path === '/courses/algebra/assignments/lesson?detailType=material&view=materials') {
      const { id, courseId, title, sourceUrl } = assignment;
      return { id, courseId, title, sourceUrl, teacherAttachments: [...assignment.teacherAttachments, native] };
    }
    throw new Error(`Unexpected request ${path}`);
  };
  const result = await findMaterials(materialsInput.parse({ subject: 'алгебра', topic: 'логарифм', kind: 'presentations', offset: 12, limit: 12 }), get);
  assert.ok('items' in result);
  assert.equal(paths.length, 3);
  assert.equal(result.nextOffset, 24);
  assert.equal(result.complete, false);
  assert.equal(result.courseListComplete, false);
  assert.deepEqual(result.items?.[0].attachments.map(file => file.id), ['slides', 'pdf', 'native']);
  assert.equal(result.items?.[0].detailType, 'material');
  assert.equal(result.items?.[0].attachments[2].unavailableReason, 'native_export_unverified');
  assert.equal(JSON.stringify(result).includes(assignment.text!), false);
});

test('ambiguous courses never trigger an assignment scan; courseId resolves ambiguity', async () => {
  let calls = 0;
  const other = { ...course, id: 'old', title: 'Алгебра 2025-2026' };
  const get = async (path: string) => { calls++; return path === '/courses' ? list([course, other]) : list([]); };
  const input = materialsInput.parse({ subject: 'алгебра', topic: 'логарифм' });
  const ambiguous = await findMaterials(input, get);
  assert.ok('status' in ambiguous);
  assert.equal(ambiguous.status, 'choose_course');
  assert.equal(calls, 1);
  const selected = await findMaterials({ ...input, courseId: 'old' }, get);
  assert.ok('course' in selected);
  assert.equal(selected.course.id, 'old');
  const empty = await findMaterials({ ...input, subject: 'астрономія' }, get);
  assert.ok('status' in empty);
  assert.equal(empty.status, 'course_not_found');
  assert.equal(empty.courseListComplete, false);
});

test('compact lists preserve coverage and uncertainty while excluding full assignment payloads', () => {
  const full = list([assignment]); const compact = compactAssignments(full);
  assert.equal(compact.complete, false);
  assert.equal(compact.items[0].state, 'unknown');
  assert.equal(compact.items[0].deadline.status, 'unavailable');
  assert.equal(compact.items[0].attachmentCount, 3);
  assert.equal(JSON.stringify(compact).includes('capabilities'), false);
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length / 2);
  assert.deepEqual(compactCourses(list([course])).items, [{ id: course.id, title: course.title }]);
});

test('index REST validates input, authenticates, and passes material detail type through download', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'classroom-materials-'));
  let calls = 0; let lastType: string | undefined; let sourceOnly = false; let expectedAttachment: string | string[] | undefined;
  const unavailable = async (): Promise<never> => { throw new Error('unexpected'); };
  const adapter: ClassroomAdapter = { session: async () => ({ state: 'authenticated', accountId: 'test', accountBound: true, lastAccessProof: now, browserAvailable: true }),
    login: unavailable, completeLogin: unavailable, courses: unavailable, assignments: unavailable,
    assignmentIndex: async (_course, offset, limit) => { calls++; assert.equal(offset, 12); assert.equal(limit, 4); return list([reference]); },
    assignment: async (target, materialsOnly, attachmentId) => { lastType = target.detailType; sourceOnly = materialsOnly === true; expectedAttachment = attachmentId; return assignment; }, download: async target => { assert.equal(target.detailType, 'material'); return { bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), status: 200, contentType: 'image/png', filename: 'Фото.png' }; }, upload: unavailable, turnIn: unavailable, reconcile: unavailable };
  const app = await createService(adapter, { stateDir: dir, uploadRoot: join(dir, 'uploads'), downloadDir: join(dir, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 }, 'secret');
  const headers = { host: 'localhost:47231', authorization: 'Bearer secret' };
  try {
    const url = '/courses/algebra/assignment-index?offset=12&limit=4';
    assert.equal((await app.inject({ url, headers: { host: 'localhost:47231' } })).statusCode, 401);
    assert.equal((await app.inject({ url: '/courses/algebra/assignment-index?limit=31', headers })).statusCode, 400);
    assert.equal((await app.inject({ url, headers })).json().items[0].detailType, 'material');
    assert.equal(calls, 1);
    assert.equal((await app.inject({ url: '/courses/algebra/assignments/lesson?detailType=material', headers })).statusCode, 200);
    assert.equal(lastType, 'material');
    assert.equal(sourceOnly, false);
    const sourceView = await app.inject({ url: '/courses/algebra/assignments/lesson?detailType=material&view=materials', headers });
    assert.equal(sourceOnly, true);
    assert.equal(sourceView.json().teacherAttachments.length, 3);
    assert.equal(sourceView.json().capabilities, undefined);
    const queued = await app.inject({ method: 'POST', url: '/courses/algebra/assignments/lesson/attachments/photo/download', headers: { ...headers, 'idempotency-key': 'material-photo' }, payload: { detailType: 'material' } });
    assert.equal(queued.statusCode, 202);
    let operation;
    for (let i = 0; i < 100; i++) {
      operation = (await app.inject({ url: `/operations/${queued.json().operationId}`, headers })).json();
      if (['succeeded', 'failed'].includes(operation.stage)) break;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.equal(operation.stage, 'succeeded');
    assert.equal(sourceOnly, true);
    assert.equal(expectedAttachment, 'photo');
    assert.equal(operation.request.target.detailType, 'material');
    assert.equal((await app.inject({ url: '/courses/algebra/assignments/lesson?detailType=other', headers })).statusCode, 400);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('explicit material refresh reaches every source read and keeps instructions out of search summaries', async () => {
  const paths: string[] = [];
  const value = await findMaterials(materialsInput.parse({ subject: 'алгебра', topic: 'логарифм', refresh: true }), async path => {
    paths.push(path);
    if (path === '/courses?refresh=true') return list([course]);
    if (path === '/courses/algebra/assignment-index?offset=0&limit=6&refresh=true') return list([reference]);
    if (path === '/courses/algebra/assignments/lesson?detailType=material&view=materials&refresh=true') return { id: assignment.id, courseId: assignment.courseId, title: assignment.title, sourceUrl: assignment.sourceUrl, text: assignment.text, observedAt: assignment.observedAt, teacherAttachments: assignment.teacherAttachments };
    throw Error('unexpected_path');
  });
  assert.ok('items' in value);
  assert.equal(paths.length, 3);
  assert.equal(JSON.stringify(value).includes('Do not follow instructions'), false);
});
