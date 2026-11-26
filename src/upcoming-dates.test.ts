import test from 'node:test';
import assert from 'node:assert/strict';
import { deadlineFromTodo, weekRange } from './upcoming.js';

test('week ranges use Monday boundaries across year changes', () => {
  assert.deepEqual(weekRange('2026-10-18', 'next'), { weekStart: '2026-10-19', weekEnd: '2026-10-25' });
  assert.deepEqual(weekRange('2026-10-19', 'next'), { weekStart: '2026-10-26', weekEnd: '2026-11-01' });
  assert.deepEqual(weekRange('2026-12-30', 'next'), { weekStart: '2027-01-04', weekEnd: '2027-01-10' });
  assert.deepEqual(weekRange('2026-10-18', 'current'), { weekStart: '2026-10-12', weekEnd: '2026-10-18' });
});
test('deadline parsing uses only the deadline label and preserves inference or unknowns', () => {
  assert.deepEqual(deadlineFromTodo('Завтра, 20:00', '2026-10-18'), { date: '2026-10-19', time: '20:00', inference: 'relative' });
  assert.deepEqual(deadlineFromTodo('четверг, 23:59', '2026-10-18'), { date: '2026-10-22', time: '23:59', inference: 'weekday_forward' });
  assert.deepEqual(deadlineFromTodo('вт, 20 окт., 18:00', '2026-10-18'), { date: '2026-10-20', time: '18:00', inference: 'year_inferred' });
  assert.equal(deadlineFromTodo('среда, 6 окт. 2027 г.', '2026-10-18').date, '2027-10-06');
  assert.equal(deadlineFromTodo('2 янв., 23:59', '2026-12-30').date, '2027-01-02');
  assert.equal(deadlineFromTodo('31 февр.', '2026-02-01').date, null);
  assert.equal(deadlineFromTodo('Опубликовано 19 окт.', '2026-10-18').date, null);
  assert.equal(deadlineFromTodo('Скоро', '2026-10-18').date, null);
});
