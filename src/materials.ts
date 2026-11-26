import { z } from 'zod';
import { assignmentReferenceSchema, assignmentSchema, courseSchema, indexQuery, listSchema, teacherViewSchema } from './contracts.js';
import { assignmentPath, coursePath } from './api-client.js';

export const materialsInput = z.strictObject({
  subject: z.string().trim().min(1).max(200),
  topic: z.string().trim().min(1).max(200).describe('Keyword stems; all words must match, e.g. логарифм.'),
  courseId: z.string().min(1).optional(),
  kind: z.enum(['all', 'presentations']).default('all'),
  refresh: z.boolean().default(false),
  ...indexQuery.shape,
  limit: z.coerce.number().int().min(1).max(12).default(6),
});
const words = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[ії]/g, 'и').replace(/є/g, 'е').replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) ?? [];
export const matches = (text: string, query: string) => {
  const terms = words(query); const content = words(text);
  return terms.length > 0 && terms.every(term => content.some(word => word.startsWith(term)));
};
export const compactAssignments = (value: unknown) => {
  const list = listSchema(assignmentSchema).parse(value);
  return { ...list, items: list.items.map(a => ({ id: a.id, courseId: a.courseId, title: a.title,
    detailType: a.sourceUrl && new URL(a.sourceUrl).pathname.includes('/m/') ? 'material' : 'assignment',
    state: a.submission.state, deadline: a.deadline, attachmentCount: a.teacherAttachments.length })) };
};
export const compactCourses = (value: unknown) => {
  const list = listSchema(courseSchema).parse(value);
  return { ...list, items: list.items.map(({ id, title }) => ({ id, title })) };
};
export const compactReferences = (value: unknown) => {
  const list = listSchema(assignmentReferenceSchema).parse(value);
  return { ...list, items: list.items.map(({ id, courseId, title, sourceUrl, detailType }) => ({ id, courseId, title, sourceUrl, detailType,
    state: 'unknown', deadline: { status: 'unavailable', rawDate: null, rawTime: null, timezone: null, instant: null }, attachmentCount: null })) };
};

export async function findMaterials(input: z.infer<typeof materialsInput>, get: (path: string) => Promise<unknown>) {
  const courses = listSchema(courseSchema).parse(await get(`/courses${input.refresh ? '?refresh=true' : ''}`));
  const candidates = courses.items.filter(c => input.courseId ? c.id === input.courseId : matches(c.title, input.subject));
  const scope = { courseListComplete: courses.complete, courseListReason: courses.incompletenessReason };
  if (candidates.length !== 1) return { ...scope, status: candidates.length ? 'choose_course' : 'course_not_found',
    courses: candidates.map(({ id, title }) => ({ id, title })) };
  const course = candidates[0];
  const index = listSchema(assignmentReferenceSchema).parse(await get(`${coursePath(course.id)}/assignment-index?offset=${input.offset}&limit=${input.limit}${input.refresh ? '&refresh=true' : ''}`));
  if (index.items.some(item => item.courseId !== course.id)) throw new Error('course_mismatch');
  const items = [];
  for (const ref of index.items.filter(item => matches(`${item.title}\n${item.preview}`, input.topic))) {
    const a = teacherViewSchema.parse(await get(`${assignmentPath(course.id, ref.id)}?detailType=${ref.detailType}&view=materials${input.refresh ? '&refresh=true' : ''}`));
    if (a.id !== ref.id || a.courseId !== course.id) throw new Error('assignment_mismatch');
    const attachments = a.teacherAttachments.filter(file => input.kind === 'all' || /\.(pptx?|pdf)$/i.test(file.name) || file.kind === 'google_slide');
    items.push({ assignmentId: a.id, detailType: ref.detailType, title: a.title, sourceUrl: a.sourceUrl,
      attachments: attachments.map(({ id, name, kind, availableDownloadFormats, unavailableReason, sourceUrl }) =>
        ({ id, name, kind, formats: availableDownloadFormats, ...(unavailableReason ? { unavailableReason } : {}), sourceUrl })) });
  }
  return { ...scope, course: { id: course.id, title: course.title }, items, scanned: index.items.length,
    complete: index.complete, incompletenessReason: index.incompletenessReason, nextOffset: index.nextPage === null ? null : Number(index.nextPage),
    searchScope: 'Loaded classwork titles and expanded previews; attachment contents are not searched.' };
}
