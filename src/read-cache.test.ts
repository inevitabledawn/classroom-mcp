import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from './service.js';
import type { Assignment, ClassroomAdapter, Session } from './contracts.js';

const now = new Date().toISOString();
const lesson: Assignment = { id: 'lesson', courseId: 'course', title: 'Logarithms', text: 'Teacher instructions', sourceUrl: null, type: 'unknown', observedAt: now,
  deadline: { status: 'unavailable', rawDate: null, rawTime: null, timezone: null, instant: null }, teacherAttachments: [],
  submission: { state: 'unknown', rawState: null, attachments: [] },
  capabilities: { download: { supported: false, reason: null, verification: 'unimplemented' }, upload: { supported: false, reason: null, verification: 'unimplemented' }, turnIn: { supported: false, reason: null, verification: 'unimplemented' } } };
const list = <T>(items: T[]) => ({ items, observedAt: now, complete: false, incompletenessReason: 'bounded', nextPage: null });

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'classroom-read-cache-'));
  const reads = { courses: 0, index: 0, teacher: 0, full: 0, session: 0 };
  let session: Session = { state: 'authenticated', accountId: 'account', accountBound: true, lastAccessProof: now, browserAvailable: true };
  const unexpected = async (): Promise<never> => { throw Error('unexpected'); };
  const adapter: ClassroomAdapter = { session: async () => { reads.session++; return session; }, login: unexpected, completeLogin: unexpected,
    courses: async () => { reads.courses++; return list([{ id: 'course', title: `Algebra ${session.accountId}`, sourceUrl: null, observedAt: now }]); },
    assignmentIndex: async (_course, offset) => { reads.index++; return list([{ id: `lesson-${offset}`, courseId: 'course', title: 'Logarithms', preview: '', sourceUrl: 'https://classroom.google.com/c/course/a/lesson/details', detailType: 'assignment' as const }]); },
    assignments: unexpected, assignment: async (_target, teacher) => { reads[teacher ? 'teacher' : 'full']++; return lesson; }, download: unexpected, upload: unexpected, turnIn: unexpected, reconcile: unexpected };
  const app = await createService(adapter, { stateDir: root, uploadRoot: root, downloadDir: root, port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 }, 'secret');
  const get = (url: string) => app.inject({ url, headers: { host: 'localhost:47231', authorization: 'Bearer secret' } });
  return { app, reads, get, setSession: (value: Session) => { session = value; }, cleanup: async () => { await app.close(); await rm(root, { recursive: true, force: true }); } };
}

test('repeated browse requests reuse validated snapshots, with paging, refresh and account isolation', async t => {
  const env = await setup();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    assert.equal((await env.get('/courses')).json().items[0].title, 'Algebra account');
    await env.get('/courses'); assert.equal(env.reads.courses, 1);
    const path = '/courses/course/assignment-index';
    assert.equal((await env.get(path)).json().items[0].id, 'lesson-0');
    await env.get(path); assert.equal(env.reads.index, 1);
    assert.equal((await env.get(`${path}?offset=12`)).json().items[0].id, 'lesson-12');
    assert.equal(env.reads.index, 2);
    await env.get(`${path}?refresh=true`); assert.equal(env.reads.index, 3);
    await env.get(`${path}?refresh=false`); assert.equal(env.reads.index, 3);
    assert.equal((await env.get(`${path}?refresh=invalid`)).statusCode, 400);
    assert.ok(env.reads.session >= 7);
    env.setSession({ state: 'unknown', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true, reason: 'account_mismatch' });
    assert.equal((await env.get(path)).statusCode, 409); assert.equal(env.reads.index, 3);
    env.setSession({ state: 'authenticated', accountId: 'other', accountBound: true, lastAccessProof: now, browserAvailable: true });
    assert.equal((await env.get('/courses')).json().items[0].title, 'Algebra other'); assert.equal(env.reads.courses, 2);
    t.mock.timers.setTime(Date.now() + 61_000);
    await env.get('/courses'); assert.equal(env.reads.courses, 3);
  } finally { await env.cleanup(); }
});

test('teacher instructions use the read cache but full submission details always reload', async () => {
  const env = await setup();
  try {
    const path = '/courses/course/assignments/lesson';
    const value = (await env.get(`${path}?view=materials`)).json();
    assert.equal(value.text, 'Teacher instructions'); assert.equal(value.submission, undefined); assert.equal(value.capabilities, undefined);
    assert.equal(value.observedAt, now);
    await env.get(`${path}?view=materials`); assert.equal(env.reads.teacher, 1);
    await env.get(path); await env.get(path); assert.equal(env.reads.full, 2);
    await env.get(`${path}?view=materials&refresh=true`); assert.equal(env.reads.teacher, 2);
  } finally { await env.cleanup(); }
});
