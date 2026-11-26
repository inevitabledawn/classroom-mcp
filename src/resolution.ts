import { z } from 'zod';
import { assignmentReferenceSchema, assignmentSchema, courseSchema, listSchema, type ClassroomAdapter } from './contracts.js';
import { FileFailure } from './files.js';
import { matches } from './materials.js';
import { teacherId } from './teacher.js';

export function assignmentUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new FileFailure('invalid_assignment_url'); }
  const match = url.pathname.match(/^(?:\/u\/\d+)?\/c\/([A-Za-z0-9_-]{1,200})\/a\/([A-Za-z0-9_-]{1,200})\/details$/);
  if (url.origin !== 'https://classroom.google.com' || url.username || url.password || url.hash || !match) throw new FileFailure('invalid_assignment_url');
  return { courseId: match[1], assignmentId: match[2] };
}
export const resolutionInput = z.strictObject({
  assignmentUrl: z.string().max(2000).optional(), courseId: teacherId.optional(), assignmentId: teacherId.optional(),
  subject: z.string().trim().min(1).max(200).optional(), title: z.string().trim().min(1).max(200).optional(),
  date: z.iso.date().optional(),
}).superRefine((value, ctx) => {
  const exact = !!value.assignmentUrl || !!value.assignmentId;
  if (value.assignmentUrl ? Object.keys(value).length !== 1 : value.assignmentId ? !value.courseId || Object.keys(value).length !== 2 : !value.title || (!value.courseId && !value.subject)) ctx.addIssue({ code: 'custom', message: 'Supply URL, exact IDs, or course/subject and title.' });
  if (!exact && value.courseId && value.subject) ctx.addIssue({ code: 'custom', message: 'Use courseId without subject.' });
});

export async function resolveAssignment(adapter: ClassroomAdapter, input: z.infer<typeof resolutionInput>) {
  if (input.assignmentUrl || input.assignmentId) return { status: 'exact_target', target: input.assignmentUrl ? assignmentUrl(input.assignmentUrl) : { courseId: input.courseId!, assignmentId: input.assignmentId! }, remoteVerified: false };
  let courseId = input.courseId;
  if (!courseId) {
    const courses = listSchema(courseSchema).parse(await adapter.courses());
    const candidates = courses.items.filter(course => matches(course.title, input.subject!));
    if (!courses.complete || candidates.length !== 1) return { status: candidates.length ? 'choose_course' : courses.complete ? 'not_found' : 'incomplete', courses: candidates.slice(0, 12).map(({ id, title }) => ({ id, title })), complete: courses.complete, reason: courses.incompletenessReason, omittedCandidates: Math.max(0, candidates.length - 12) };
    courseId = candidates[0].id;
  }
  if (!adapter.assignmentIndex) throw new FileFailure('unsupported_operation');
  const candidates = new Map<string, z.infer<typeof assignmentReferenceSchema>>();
  const reasons = new Set<string>();
  let offset = 0, scanned = 0;
  for (;;) {
    const limit = Math.min(12, 100 - scanned);
    const page = listSchema(assignmentReferenceSchema).parse(await adapter.assignmentIndex(courseId, offset, limit));
    if (page.items.length > limit) throw new FileFailure('invalid_index_page');
    scanned += page.items.length;
    if (!page.complete) reasons.add(page.incompletenessReason!);
    for (const item of page.items) {
      if (item.courseId !== courseId) throw new FileFailure('state_conflict');
      if (item.detailType !== 'assignment' || !matches(`${item.title}\n${item.preview}`, input.title!)) continue;
      const target = assignmentUrl(item.sourceUrl);
      if (target.courseId !== courseId || target.assignmentId !== item.id) throw new FileFailure('state_conflict');
      candidates.set(item.id, item);
    }
    if (page.nextPage === null) break;
    const next = Number(page.nextPage);
    if (!Number.isSafeInteger(next) || next <= offset) throw new FileFailure('invalid_pagination');
    if (scanned >= 100 || next >= 100) { reasons.add('scan_limit_100_rows'); break; }
    offset = next;
  }
  let selected = [...candidates.values()];
  if (input.date) {
    if (selected.length > 12) reasons.add('date_detail_limit_12');
    const filtered = [];
    for (const ref of selected.slice(0, 12)) {
      const observed = assignmentSchema.parse(await adapter.assignment({ courseId, assignmentId: ref.id }, true));
      if (observed.id !== ref.id || observed.courseId !== courseId) throw new FileFailure('state_conflict');
      const { instant, timezone } = observed.deadline;
      if (!instant || !timezone) { reasons.add('deadline_unknown'); filtered.push(ref); continue; }
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
      if (date === input.date) filtered.push(ref);
    }
    selected = filtered;
  }
  const complete = reasons.size === 0;
  return { status: complete && selected.length === 1 ? 'resolved' : selected.length > 1 ? 'ambiguous' : complete ? 'not_found' : 'incomplete',
    ...(complete && selected.length === 1 ? { target: { courseId, assignmentId: selected[0].id } } : {}),
    candidates: selected.slice(0, 12).map(({ preview, ...item }) => item), omittedCandidates: Math.max(0, selected.length - 12),
    observedAt: new Date().toISOString(), complete, coverage: { scanned, rowLimit: 100, reasons: [...reasons] } };
}
