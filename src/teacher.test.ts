import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from './service.js';
import type { ClassroomAdapter } from './contracts.js';
import { runtimeHeaders } from './runtime.js';

const now = () => new Date().toISOString();
const session = { state: 'authenticated', accountId: 'teacher', accountBound: true, lastAccessProof: now(), browserAvailable: true };
const list = (items: unknown[]) => ({ items, complete: false, incompletenessReason: 'visible_only', observedAt: now(), nextPage: null });
const course = { id: 'course', title: 'Test', sourceUrl: 'https://classroom.google.com/c/course', observedAt: now() };
const assignment = { courseId: 'course', id: 'work', title: 'Test', text: 'Solve', maxPoints: 10, sourceUrl: 'https://classroom.google.com/c/course/a/work/details', attachments: [], observedAt: now() };
const work = () => ({ courseId: 'course', assignmentId: 'work', studentId: 'student', studentName: 'Test Student', state: 'submitted', rawState: 'Handed in', grade: null as number | null, maxPoints: 10, attachments: [], detailLoaded: true, text: '', sourceUrl: 'https://classroom.google.com/c/course/a/work/submissions/by-status/and-sort-name/student/student', observedAt: now() });
const base = '/teacher/courses/course/assignments/work';
async function setup(overrides: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'teacher-test-'));
  const current = work(); let writes = 0;
  const adapter = { session: async () => session, teacherCourses: async () => list([course]), teacherAssignments: async () => list([assignment]), teacherAssignment: async () => assignment,
    teacherSubmissions: async () => list([current]), teacherSubmission: async () => ({ ...current, observedAt: now() }),
    teacherSetGrade: async (_target: unknown, _student: string, body: { grade: number }, before: () => Promise<void>) => { await before(); writes++; current.grade = body.grade; },
    teacherReturn: async (_target: unknown, _student: string, _body: unknown, before: () => Promise<void>) => { await before(); writes++; current.state = 'returned'; },
    ...overrides } as unknown as ClassroomAdapter;
  const app = await createService(adapter, { role: 'teacher', stateDir: dir, uploadRoot: dir, downloadDir: dir, port: 47231, maxUploadBytes: 1000, queueLimit: 10, queueWaitMs: 1000 }, 'secret');
  const identity = await runtimeHeaders('teacher');
  const request = (method: 'GET' | 'POST', url: string, payload?: unknown, key?: string) => app.inject({ method, url, headers: { ...identity, host: 'localhost:47231', authorization: 'Bearer secret', 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const operation = async (response: Awaited<ReturnType<typeof request>>) => {
    assert.equal(response.statusCode, 202, response.body);
    return (await request('GET', `/operations/${response.json().operationId}?waitSeconds=1`)).json();
  };
  return { app, request, operation, current, writes: () => writes, close: async () => { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}
test('teacher reads expose bounded courses, assignments, submissions and work detail', async () => {
  const s = await setup(); try {
    for (const path of ['/teacher/courses', '/teacher/courses/course/assignments', `${base}/submissions`, `${base}/submissions/student`, base]) {
      const response = await s.request('GET', path); assert.equal(response.statusCode, 200, response.body);
    }
  } finally { await s.close(); }
});
test('teacher grades compare fresh state, reject stale inputs and deduplicate writes', async () => {
  const s = await setup(); try {
    const body = { grade: 8, expectedGrade: null, expectedState: 'submitted', expectedAttachmentIds: [] };
    const path = `${base}/submissions/student/grade`;
    const first = await s.request('POST', path, body, 'grade-1');
    assert.equal((await s.operation(first)).stage, 'succeeded');
    assert.equal(s.current.grade, 8);
    assert.equal((await s.request('POST', path, body, 'grade-1')).json().operationId, first.json().operationId);
    assert.equal(s.writes(), 1);
    assert.equal((await s.operation(await s.request('POST', path, body, 'stale'))).stage, 'failed');
    assert.equal((await s.request('POST', path, { ...body, grade: -1 }, 'negative')).statusCode, 400);
    assert.equal((await s.operation(await s.request('POST', path, { ...body, expectedGrade: 8, grade: 11 }, 'over-max'))).stage, 'failed');
    assert.equal(s.writes(), 1);
  } finally { await s.close(); }
});
test('teacher unknown write blocks a new key and reconciliation only reads', async () => {
  let called = 0;
  const s = await setup({ teacherSetGrade: async (_t: unknown, _s: unknown, _b: unknown, before: () => Promise<void>) => { await before(); called++; throw new Error('connection_lost'); } });
  try {
    const body = { grade: 8, expectedGrade: null, expectedState: 'submitted', expectedAttachmentIds: [] };
    const first = await s.operation(await s.request('POST', `${base}/submissions/student/grade`, body, 'unknown'));
    assert.equal(first.stage, 'outcome_unknown');
    assert.equal((await s.request('POST', `${base}/submissions/student/grade`, body, 'retry')).statusCode, 409);
    s.current.grade = 8;
    const reconciled = await s.operation(await s.request('POST', `/operations/${first.id}/reconcile`, {}, 'reconcile'));
    assert.equal(reconciled.result.verdict, 'succeeded'); assert.equal(called, 1);
  } finally { await s.close(); }
});
test('teacher return requires current grade and work snapshot', async () => {
  const s = await setup(); try {
    s.current.grade = 8;
    const op = await s.operation(await s.request('POST', `${base}/submissions/student/return`, { expectedGrade: 8, expectedState: 'submitted', expectedAttachmentIds: [] }, 'return'));
    assert.equal(op.stage, 'succeeded'); assert.equal(s.current.state, 'returned');
  } finally { await s.close(); }
});
test('teacher routes reject account mismatch and invalid identifiers', async () => {
  const s = await setup({ session: async () => ({ ...session, accountBound: false, reason: 'account_mismatch' }) });
  try {
    assert.equal((await s.request('GET', '/teacher/courses')).statusCode, 409);
    assert.equal((await s.request('GET', '/teacher/courses/bad%2Fid/assignments')).statusCode, 400);
  } finally { await s.close(); }
});
test('teacher create verifies returned assignment and journals before external creation', async () => {
  let creates = 0;
  const created = { ...assignment, id: 'new', title: 'New task', text: 'Instructions' };
  const s = await setup({ teacherCreateAssignment: async (_course: string, _body: unknown, before: () => Promise<void>) => { await before(); creates++; return created; }, teacherAssignment: async () => created });
  try {
    const body = { title: 'New task', text: 'Instructions', maxPoints: 10 };
    const response = await s.request('POST', '/teacher/courses/course/assignments', body, 'new-task');
    assert.equal((await s.operation(response)).stage, 'succeeded');
    assert.equal((await s.request('POST', '/teacher/courses/course/assignments', body, 'new-task')).json().operationId, response.json().operationId);
    assert.equal(creates, 1);
  } finally { await s.close(); }
});
test('unknown creation blocks course writes and cannot be reconciled by title alone', async () => {
  const s = await setup({ teacherCreateAssignment: async (_course: string, _body: unknown, before: () => Promise<void>) => { await before(); throw new Error('lost'); } });
  try {
    const body = { title: 'New task', text: '', maxPoints: 10 };
    const op = await s.operation(await s.request('POST', '/teacher/courses/course/assignments', body, 'new-task'));
    assert.equal(op.stage, 'outcome_unknown');
    assert.equal((await s.request('POST', `${base}/submissions/student/grade`, { grade: 8, expectedGrade: null, expectedState: 'submitted', expectedAttachmentIds: [] }, 'grade')).statusCode, 409);
    const result = await s.operation(await s.request('POST', `/operations/${op.id}/reconcile`, {}, 'resolve'));
    assert.equal(result.result.verdict, 'unknown');
  } finally { await s.close(); }
});
test('teacher downloads reject unexpected HTML and unavailable attachments', async () => {
  const s = await setup({ teacherDownload: async () => ({ bytes: Buffer.from('<html>Sign in</html>'), contentType: 'text/html', status: 200, filename: 'answer.pdf' }) });
  try {
    const file = { id: 'file', name: 'answer.pdf', sourceUrl: 'https://drive.google.com/file/d/file/view', owner: 'student', kind: 'drive_binary', mimeType: 'application/pdf', availableDownloadFormats: ['original'], unavailableReason: null };
    (s.current.attachments as unknown[]).push(file);
    const op = await s.operation(await s.request('POST', `${base}/submissions/student/attachments/file/download`, {}, 'download'));
    assert.equal(op.stage, 'failed'); assert.equal(op.error.code, 'download_login_or_error');
    const missing = await s.operation(await s.request('POST', `${base}/submissions/student/attachments/missing/download`, {}, 'missing'));
    assert.equal(missing.stage, 'failed');
  } finally { await s.close(); }
});

test('teacher download REST chooses a native PDF default and validates explicit export formats', async () => {
  const formats: unknown[] = [];
  const s = await setup({ teacherDownload: async (_target: unknown, _student: unknown, _id: unknown, format: unknown) => {
    formats.push(format);
    return { bytes: Buffer.from('%PDF-1.4\nexport'), contentType: 'application/pdf', status: 200, filename: 'answer.pdf' };
  } });
  try {
    (s.current.attachments as unknown[]).push({ id: 'file', name: 'Document', sourceUrl: 'https://docs.google.com/document/d/doc/edit', owner: 'student', kind: 'google_doc', mimeType: null, availableDownloadFormats: ['pdf', 'docx'], unavailableReason: null });
    const path = `${base}/submissions/student/attachments/file/download`;
    const result = await s.operation(await s.request('POST', path, {}, 'native-default'));
    assert.equal(result.stage, 'succeeded');
    assert.deepEqual(formats, ['pdf']);
    const invalid = await s.operation(await s.request('POST', path, { format: 'xlsx' }, 'native-invalid'));
    assert.equal(invalid.stage, 'failed');
    assert.equal(invalid.error.code, 'unsupported_operation');
    assert.deepEqual(formats, ['pdf']);
  } finally { await s.close(); }
});
