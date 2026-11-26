import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createService } from './service.js';
import type { ClassroomAdapter } from './contracts.js';

const now = new Date().toISOString();
const fixture = { week: 'next' as const, weekStart: '2026-10-19', weekEnd: '2026-10-25', timezone: 'Europe/Kiev', observedAt: now,
  sourceUrl: 'https://classroom.google.com/a/not-turned-in/all', items: [], unresolved: [], withoutDeadlineCount: 21,
  groups: [{ label: 'На этой неделе', expectedCount: 7, seenCount: 7 }], complete: false, limitations: ['assigned_view_only'] };

test('weekly deadline route reads one global overview and reuses its short account-bound cache', async () => {
  const root = await mkdtemp(join(tmpdir(), 'classroom-upcoming-')); let reads = 0;
  const unexpected = async (): Promise<never> => { throw Error('course_fanout_or_detail_hydration'); };
  const adapter: ClassroomAdapter = Object.assign({ session: async () => ({ state: 'authenticated' as const, accountId: 'account', accountBound: true, lastAccessProof: now, browserAvailable: true }),
    login: unexpected, completeLogin: unexpected, courses: unexpected, assignments: unexpected, assignment: unexpected, download: unexpected, upload: unexpected, turnIn: unexpected, reconcile: unexpected },
    { upcoming: async (week: string) => { reads++; assert.equal(week, 'next'); return fixture; } });
  const config = { stateDir: root, uploadRoot: join(root, 'uploads'), downloadDir: join(root, 'downloads'), port: 47231, maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const app = await createService(adapter, config, 'secret');
  const headers = { host: 'localhost:47231', authorization: 'Bearer secret' };
  try {
    const first = await app.inject({ url: '/upcoming', headers });
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().weekStart, '2026-10-19');
    assert.equal(first.json().withoutDeadlineCount, 21);
    assert.equal(first.json().cached, false);
    const second = await app.inject({ url: '/upcoming', headers });
    assert.equal(second.json().cached, true); assert.equal(reads, 1);
    assert.equal((await app.inject({ url: '/upcoming?refresh=true', headers })).json().cached, false);
    assert.equal(reads, 2);
    assert.equal((await app.inject({ url: '/upcoming?week=invalid', headers })).statusCode, 400);
    assert.equal((await app.inject({ url: '/upcoming' })).statusCode, 401);
    adapter.session = async () => ({ state: 'unknown', accountId: null, accountBound: false, lastAccessProof: null, browserAvailable: true, reason: 'account_mismatch' });
    assert.equal((await app.inject({ url: '/upcoming', headers })).statusCode, 409);
    assert.equal(reads, 2);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});
