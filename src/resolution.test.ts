import test from 'node:test';
import assert from 'node:assert/strict';
import { preparationFixture } from './preparation-fixture.js';
import { resolveAssignment, resolutionInput, assignmentUrl } from './resolution.js';

test('resolver bypasses searches for exact IDs/URLs and rejects materials and hostile URLs', async () => {
  const f = await preparationFixture();
  try {
    const exact = await resolveAssignment(f.adapter, resolutionInput.parse({ assignmentUrl: f.assignment.sourceUrl }));
    assert.equal(exact.status, 'exact_target');
    assert.deepEqual(exact.target, { courseId: 'course', assignmentId: 'exact' });
    assert.equal(f.counts.courses + f.counts.indexes + f.counts.assignments, 0);
    for (const url of ['https://classroom.google.com/c/course/m/exact/details', 'https://evil.test/c/course/a/exact/details', 'https://user@classroom.google.com/c/course/a/exact/details', 'https://classroom.google.com/c/course/a/../details']) assert.throws(() => assignmentUrl(url));
    assert.throws(() => resolutionInput.parse({ assignmentId: 'exact' }));
  } finally { await f.close(); }
});

test('duplicate titles and one match in incomplete coverage never resolve; known course never enumerates courses', async () => {
  const f = await preparationFixture();
  try {
    const input = resolutionInput.parse({ courseId: 'course', title: 'Duplicate title' });
    const multiple = await resolveAssignment(f.adapter, input);
    assert.equal(multiple.status, 'ambiguous');
    assert.ok(!('target' in multiple));
    const original = f.adapter.assignmentIndex!;
    f.adapter.assignmentIndex = async (...args) => { const list = await original(...args); return { ...list, items: list.items.slice(0, 1) }; };
    assert.equal((await resolveAssignment(f.adapter, input)).status, 'incomplete');
    f.adapter.assignmentIndex = async (...args) => { const list = await original(...args); return { ...list, complete: true, incompletenessReason: null, items: list.items.slice(0, 1) }; };
    assert.equal((await resolveAssignment(f.adapter, input)).status, 'resolved');
    assert.equal(f.counts.courses + f.counts.assignments + f.counts.downloads + f.counts.writes, 0);
  } finally { await f.close(); }
});

test('resolver stops bounded scans and fails non-advancing pagination', async () => {
  const f = await preparationFixture();
  try {
    const original = f.adapter.assignmentIndex!;
    f.adapter.assignmentIndex = async (...args) => ({ ...await original(...args), nextPage: '0' });
    await assert.rejects(resolveAssignment(f.adapter, resolutionInput.parse({ courseId: 'course', title: 'Duplicate' })), { code: 'invalid_pagination' });
    f.adapter.assignmentIndex = async (...args) => ({ ...await original(...args), nextPage: '100' });
    const bounded = await resolveAssignment(f.adapter, resolutionInput.parse({ courseId: 'course', title: 'Duplicate' }));
    assert.equal(bounded.complete, false);
    assert.ok('coverage' in bounded && bounded.coverage.reasons.includes('scan_limit_100_rows'));
  } finally { await f.close(); }
});

test('date resolution preserves unknown deadlines and uses only proven source timezones', async () => {
  const f = await preparationFixture();
  try {
    const original = f.adapter.assignmentIndex!;
    f.adapter.assignmentIndex = async (...args) => ({ ...await original(...args), items: (await original(...args)).items.slice(0, 1), complete: true, incompletenessReason: null });
    const input = resolutionInput.parse({ courseId: 'course', title: 'Duplicate', date: '2026-10-29' });
    assert.equal((await resolveAssignment(f.adapter, input)).status, 'incomplete');
    f.assignment.deadline = { status: 'known', instant: '2026-10-29T20:00:00Z', timezone: 'Europe/Kyiv', rawDate: '29 October', rawTime: '22:00' };
    assert.equal((await resolveAssignment(f.adapter, input)).status, 'resolved');
    assert.equal((await resolveAssignment(f.adapter, { ...input, date: '2026-10-30' })).status, 'not_found');
  } finally { await f.close(); }
});
