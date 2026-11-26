import { z } from 'zod';
import { attachmentSchema, type DownloadData, type ListResult, type Course, type Target } from './contracts.js';
import type { DownloadFormat } from './attachment-source.js';

export const teacherId = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
export const teacherCourseParams = z.strictObject({ courseId: teacherId });
export const teacherTarget = teacherCourseParams.extend({ assignmentId: teacherId });
export const studentTarget = teacherTarget.extend({ studentId: teacherId });
export const teacherAssignmentSchema = z.strictObject({
  courseId: teacherId, id: teacherId, title: z.string(), text: z.string().nullable(),
  maxPoints: z.number().nonnegative().nullable(), attachments: z.array(attachmentSchema),
  sourceUrl: z.string().url(), observedAt: z.string().datetime(),
});
export const teacherSubmissionSchema = z.strictObject({
  courseId: teacherId, assignmentId: teacherId, studentId: teacherId, studentName: z.string(),
  state: z.enum(['assigned', 'submitted', 'returned', 'unknown']), rawState: z.string(),
  grade: z.number().nonnegative().nullable(), maxPoints: z.number().nonnegative().nullable(),
  attachments: z.array(attachmentSchema), detailLoaded: z.boolean().default(false), text: z.string(), sourceUrl: z.string().url(), observedAt: z.string().datetime(),
});
export const createAssignmentBody = z.strictObject({
  title: z.string().trim().min(1).max(300), text: z.string().max(8000).default(''),
  maxPoints: z.number().int().min(1).max(1000).default(100),
});
export const expectedWork = z.strictObject({
  expectedGrade: z.number().nonnegative().nullable(), expectedState: z.enum(['assigned', 'submitted', 'returned']),
  expectedAttachmentIds: z.array(teacherId).max(100).refine(ids => new Set(ids).size === ids.length, 'duplicate attachment ID'),
});
export const gradeBody = expectedWork.extend({ grade: z.number().min(0).max(1000) });
export type TeacherAssignment = z.infer<typeof teacherAssignmentSchema>;
export type TeacherSubmission = z.infer<typeof teacherSubmissionSchema>;
export type CreateAssignment = z.infer<typeof createAssignmentBody>;
export type ExpectedWork = z.infer<typeof expectedWork>;
export type GradeBody = z.infer<typeof gradeBody>;
export const sameAttachmentIds = (actual: string[], expected: string[]) => actual.length === expected.length && new Set(actual).size === actual.length && actual.every(id => expected.includes(id));
export function workMatches(work: TeacherSubmission, expected: ExpectedWork): boolean {
  return work.detailLoaded && work.state === expected.expectedState && work.grade === expected.expectedGrade && sameAttachmentIds(work.attachments.map(a => a.id), expected.expectedAttachmentIds);
}
export interface TeacherAdapter {
  teacherCourses?(): Promise<ListResult<Course>>;
  teacherAssignments?(courseId: string, offset: number, limit: number): Promise<ListResult<TeacherAssignment>>;
  teacherAssignment?(target: Target): Promise<TeacherAssignment>;
  teacherSubmissions?(target: Target, offset: number, limit: number): Promise<ListResult<TeacherSubmission>>;
  teacherSubmission?(target: Target, studentId: string): Promise<TeacherSubmission>;
  teacherCreateAssignment?(courseId: string, body: CreateAssignment, before: () => Promise<void>): Promise<TeacherAssignment>;
  teacherSetGrade?(target: Target, studentId: string, body: GradeBody, before: () => Promise<void>): Promise<void>;
  teacherReturn?(target: Target, studentId: string, body: ExpectedWork, before: () => Promise<void>): Promise<void>;
  teacherDownload?(target: Target, studentId: string, attachmentId: string, format?: DownloadFormat): Promise<DownloadData>;
  teacherMaterialDownload?(target: Target, attachmentId: string, format?: DownloadFormat): Promise<DownloadData>;
}
