import { z } from 'zod';
import type { TeacherAdapter } from './teacher.js';
import type { Upcoming } from './upcoming.js';

export const detailTypeSchema = z.enum(['assignment', 'material']);
export const targetSchema = z.strictObject({ courseId: z.string().min(1), assignmentId: z.string().min(1), detailType: detailTypeSchema.optional() });
export type Target = z.infer<typeof targetSchema>;
export const uploadBody = z.strictObject({ relativePath: z.string().min(1) });
export const turnInBody = z.strictObject({
  expectedState: z.enum(['not_submitted', 'submitted', 'returned', 'unknown']),
  expectedAttachmentIds: z.array(z.string().min(1)).refine(ids => new Set(ids).size === ids.length, 'duplicate attachment ID'),
  allowEmpty: z.boolean().default(false),
});
export const downloadBody = z.strictObject({ format: z.enum(['original', 'pdf', 'docx', 'xlsx', 'pptx']).optional(), detailType: detailTypeSchema.optional() });
export const emptyBody = z.strictObject({});

export const attachmentSchema = z.strictObject({
  id: z.string().min(1), name: z.string(), sourceUrl: z.string().nullable(),
  kind: z.enum(['drive_binary', 'google_doc', 'google_sheet', 'google_slide', 'html', 'external_link', 'folder', 'form', 'unknown']),
  owner: z.enum(['teacher', 'student']), mimeType: z.string().nullable(),
  availableDownloadFormats: z.array(z.enum(['original', 'pdf', 'docx', 'xlsx', 'pptx'])), unavailableReason: z.string().nullable(),
});
export type Attachment = z.infer<typeof attachmentSchema>;
export const deadlineSchema = z.strictObject({
  status: z.enum(['known', 'none', 'unavailable', 'parse_error']), rawDate: z.string().nullable(), rawTime: z.string().nullable(),
  timezone: z.string().nullable(), instant: z.string().datetime().nullable(),
}).refine(value => value.instant === null || (value.status === 'known' && value.timezone !== null), 'instant requires proven timezone');
export const submissionSchema = z.strictObject({
  state: z.enum(['not_submitted', 'submitted', 'returned', 'unknown']), rawState: z.string().nullable(),
  grade: z.number().nonnegative().nullable().optional(),
  attachments: z.array(attachmentSchema),
});
export const capabilitiesSchema = z.strictObject({
  download: z.strictObject({ supported: z.boolean(), reason: z.string().nullable(), verification: z.enum(['local_only', 'live_verified', 'unimplemented']) }),
  upload: z.strictObject({ supported: z.boolean(), reason: z.string().nullable(), verification: z.enum(['local_only', 'live_verified', 'unimplemented']) }),
  turnIn: z.strictObject({ supported: z.boolean(), reason: z.string().nullable(), verification: z.enum(['local_only', 'live_verified', 'unimplemented']) }),
});
const submissionDiagnosticsSchema = z.strictObject({
  panelCount: z.number().int().nonnegative(), containerVisible: z.boolean(),
  containerCount: z.number().int().nonnegative(), visibleCardCount: z.number().int().nonnegative(),
  hiddenCardCount: z.number().int().nonnegative(), missingIdCount: z.number().int().nonnegative(), duplicateIdCount: z.number().int().nonnegative(),
  loading: z.boolean(), emptySignal: z.enum(['visible_legacy', 'editable_mark_done', 'none']),
  controls: z.strictObject({ add: z.number().int().nonnegative(), markDone: z.number().int().nonnegative(), submit: z.number().int().nonnegative(), undo: z.number().int().nonnegative() }),
  settled: z.boolean(), reason: z.string().nullable(),
});
export const assignmentSchema = z.strictObject({
  id: z.string().min(1), courseId: z.string().min(1), title: z.string(), text: z.string().nullable(), sourceUrl: z.string().nullable(),
  type: z.enum(['assignment', 'question', 'form', 'unknown']), deadline: deadlineSchema,
  maxPoints: z.number().nonnegative().nullable().optional(),
  teacherAttachments: z.array(attachmentSchema), submission: submissionSchema, capabilities: capabilitiesSchema,
  submissionDiagnostics: submissionDiagnosticsSchema.optional(),
  observedAt: z.string().datetime(),
});
export type Assignment = z.infer<typeof assignmentSchema>;
export const teacherViewSchema = assignmentSchema.pick({ id: true, courseId: true, title: true, text: true, sourceUrl: true, teacherAttachments: true, observedAt: true }).partial({ text: true, observedAt: true });
export const refreshQuery = z.strictObject({ refresh: z.enum(['true', 'false']).default('false') });
export const courseSchema = z.strictObject({ id: z.string().min(1), title: z.string(), sourceUrl: z.string().nullable(), observedAt: z.string().datetime() });
export type Course = z.infer<typeof courseSchema>;
export const assignmentReferenceSchema = z.strictObject({
  id: z.string().min(1), courseId: z.string().min(1), title: z.string(), preview: z.string(), sourceUrl: z.string(), detailType: detailTypeSchema,
});
export type AssignmentReference = z.infer<typeof assignmentReferenceSchema>;
export const indexQuery = z.strictObject({ offset: z.coerce.number().int().min(0).max(10000).default(0), limit: z.coerce.number().int().min(1).max(30).default(12) });
export const listSchema = <T extends z.ZodType>(item: T) => z.strictObject({ items: z.array(item), complete: z.boolean(), incompletenessReason: z.string().nullable(), observedAt: z.string().datetime(), nextPage: z.string().nullable() }).refine(value => value.complete ? value.incompletenessReason === null : value.incompletenessReason !== null);
export type ListResult<T> = { items: T[]; complete: boolean; incompletenessReason: string | null; observedAt: string; nextPage: string | null };
export const sessionSchema = z.strictObject({
  state: z.enum(['authenticated', 'login_required', 'challenge_required', 'unknown']), accountId: z.string().nullable(),
  accountBound: z.boolean(), lastAccessProof: z.string().datetime().nullable(), browserAvailable: z.boolean(),
  reason: z.string().nullable().optional(),
});
export type Session = z.infer<typeof sessionSchema>;
export type DownloadData = { bytes: Uint8Array; contentType: string | null; status: number | null; browserDownloadCompleted?: boolean; filename: string | null };
export type Readback = { verdict: 'succeeded' | 'failed' | 'unknown'; evidence?: string };

/** Browser ownership, account binding, and source verification belong inside this adapter. */
export interface ClassroomAdapter extends TeacherAdapter {
  close?(): Promise<void>;
  cancelRead?(): Promise<void>;
  browserStatus?(): 'not_started' | 'headless' | 'manual_login' | 'unavailable';
  session(): Promise<Session>;
  login(): Promise<Session>;
  completeLogin(): Promise<Session>;
  loginState?(): { nativeAlive: boolean; finished?: boolean };
  finishLogin?(token: string): boolean;
  signalLoginFinish?(): boolean;
  upcoming?(week: 'current' | 'next'): Promise<Upcoming>;
  courses(): Promise<ListResult<Course>>;
  assignments(courseId: string): Promise<ListResult<Assignment>>;
  assignmentIndex?(courseId: string, offset: number, limit: number): Promise<ListResult<AssignmentReference>>;
  assignment(target: Target, materialsOnly?: boolean, expectedAttachmentId?: string | string[]): Promise<Assignment>;
  download(target: Target, attachmentId: string, format: 'original' | 'pdf' | 'docx' | 'xlsx' | 'pptx'): Promise<DownloadData>;
  upload(target: Target, snapshotPath: string, name: string, beforeAttachmentIds: string[], record: (phase: 'file_selected' | 'classroom_add_clicked', driveFileId?: string) => Promise<void>): Promise<void>;
  turnIn(target: Target, expectedAttachmentIds: string[], beforeConfirm: () => Promise<void>): Promise<void>;
  reconcile(operation: Operation): Promise<Readback>;
}

export type OperationStage = 'queued' | 'running' | 'action_started' | 'verifying' | 'succeeded' | 'failed' | 'outcome_unknown';
export type Operation = {
  id: string; key: string; request: { route: string; target?: Target; body: unknown };
  stage: OperationStage; createdAt: string; updatedAt: string;
  result?: unknown; error?: { code: string; message: string };
  accountScope?: string;
  snapshot?: { path: string; name: string; sha256: string; size: number };
  beforeAttachmentIds?: string[];
  uploadPhase?: 'file_selected' | 'classroom_add_clicked';
  driveFileId?: string;
};
