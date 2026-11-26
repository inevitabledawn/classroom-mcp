import { z } from 'zod';

export const upcomingInput = z.strictObject({ week: z.enum(['current', 'next']).default('next'), refresh: z.boolean().default(false) });
const parsedDeadline = z.strictObject({ date: z.string().nullable(), time: z.string().nullable(), inference: z.enum(['relative', 'explicit', 'weekday_forward', 'year_inferred', 'unavailable']) });
const rowSchema = z.strictObject({ courseId: z.string().min(1), assignmentId: z.string().min(1), title: z.string(), course: z.string(), sourceUrl: z.url(), rawDeadline: z.string(), deadline: parsedDeadline });
export const upcomingSchema = z.strictObject({
  week: z.enum(['current', 'next']), weekStart: z.string(), weekEnd: z.string(), timezone: z.string(), observedAt: z.iso.datetime(), sourceUrl: z.url(),
  items: z.array(rowSchema), unresolved: z.array(rowSchema), withoutDeadlineCount: z.number().int().nonnegative().nullable(),
  groups: z.array(z.strictObject({ label: z.string(), expectedCount: z.number().int().nonnegative().nullable(), seenCount: z.number().int().nonnegative() })),
  complete: z.boolean(), limitations: z.array(z.string()),
});
export type Upcoming = z.infer<typeof upcomingSchema>;
const iso = (date: Date) => date.toISOString().slice(0, 10);
const shift = (today: string, days: number) => iso(new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000));
export function weekRange(today: string, week: 'current' | 'next') {
  const day = new Date(`${today}T00:00:00Z`).getUTCDay();
  const weekStart = shift(today, -((day + 6) % 7) + (week === 'next' ? 7 : 0));
  return { weekStart, weekEnd: shift(weekStart, 6) };
}
export function deadlineFromTodo(raw: string, today: string): z.infer<typeof parsedDeadline> {
  const text = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  const unavailable: z.infer<typeof parsedDeadline> = { date: null, time: null, inference: 'unavailable' };
  if (/опублик|posted|published/.test(text)) return unavailable;
  const time = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  const result = (date: string, inference: z.infer<typeof parsedDeadline>['inference']) => ({ date, time: time ? `${time[1].padStart(2, '0')}:${time[2]}` : null, inference });
  if (/сегодня/.test(text)) return result(today, 'relative');
  if (/завтра/.test(text)) return result(shift(today, 1), 'relative');
  const months = ['янв', 'фев', 'мар', 'апр', 'ма[йя]', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const month = months.findIndex(name => new RegExp(`\\d+ ${name}`).test(text));
  const parts = month >= 0 ? text.match(/(\d{1,2})\s+[а-я]+\.?\s*(\d{4})?/u) : null;
  if (parts) {
    const year = Number(parts[2] ?? today.slice(0, 4));
    const make = (y: number) => `${y}-${String(month + 1).padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
    let date = make(year);
    if (!parts[2] && date < today) date = make(year + 1);
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || iso(parsed) !== date) return unavailable;
    return result(date, parts[2] ? 'explicit' : 'year_inferred');
  }
  const weekdays = ['воскресенье|вс', 'понедельник|пн', 'вторник|вт', 'среда|ср', 'четверг|чт', 'пятница|пт', 'суббота|сб'];
  const weekday = weekdays.findIndex(name => new RegExp(`^(?:${name})(?:,|\\s|$)`).test(text));
  if (weekday >= 0) return result(shift(today, (weekday - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7), 'weekday_forward');
  return unavailable;
}
