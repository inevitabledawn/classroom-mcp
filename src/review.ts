import { z } from 'zod';
import type { Attachment, ClassroomAdapter } from './contracts.js';
import { teacherAssignmentSchema, teacherSubmissionSchema, studentTarget } from './teacher.js';
import { preparationInput } from './preparation.js';
import { buildContext, contextInput, saveJson } from './context.js';
import { appendFile, readFile } from 'node:fs/promises';
import { defaultFormat, FileFailure } from './files.js';
import type { Config } from './private.js';
import { assignmentUrl } from './resolution.js';
import { preparationLimits } from './preparation-limits.js';
import { downloadSource } from './attachment-source.js';

export const reviewInput = studentTarget.extend({
  teacherAttachmentIds: preparationInput.shape.attachmentIds,
  studentAttachmentIds: preparationInput.shape.attachmentIds,
  freshness: preparationInput.shape.freshness,
}).refine(input => input.teacherAttachmentIds.length + input.studentAttachmentIds.length <= 10, 'Select at most 10 files in total.');

export function sourceGradeReadiness(file: Attachment, evidenceStatus?: string): string {
  const extension = file.name.split('.').at(-1)?.toLowerCase();
  if (file.kind === 'external_link') {
    try {
      const url = new URL(file.sourceUrl ?? '');
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return 'manual_or_unsupported';
      return 'isolated_browser_required';
    } catch { return 'manual_or_unsupported'; }
  }
  if (/^(mp3|wav|m4a|aac|ogg|flac|mp4|mov|mkv|webm|avi)$/.test(extension ?? '')) return 'manual_or_unsupported';
  if (/^(zip|rar|7z|tar|gz|tgz)$/.test(extension ?? '')) return 'manual_or_unsupported';
  if (/^(doc|xls|ppt)$/.test(extension ?? '')) return 'manual_or_unsupported';
  if (!evidenceStatus) return 'evidence_incomplete';
  if (evidenceStatus === 'unsupported') return 'manual_or_unsupported';
  if (evidenceStatus === 'unreadable') return 'evidence_incomplete';
  if (['pptx', 'docx'].includes(extension ?? '')) return 'layout_render_required';
  return 'agent_inspection_required';
}

export async function prepareReview(adapter: ClassroomAdapter, config: Config, accountId: string, input: z.infer<typeof reviewInput>, operationId: string, progress: (value: unknown) => Promise<void> = async () => {}) {
  if (config.role !== 'teacher' || !adapter.teacherAssignment || !adapter.teacherSubmission) throw new FileFailure('role_forbidden');
  const target = { courseId: input.courseId, assignmentId: input.assignmentId };
  const deadline = Date.now() + preparationLimits.durationMs;
  const assignment = teacherAssignmentSchema.parse(await adapter.teacherAssignment(target));
  const work = teacherSubmissionSchema.parse(await adapter.teacherSubmission(target, input.studentId));
  const source = assignmentUrl(assignment.sourceUrl);
  const workUrl = new URL(work.sourceUrl);
  if (workUrl.origin !== 'https://classroom.google.com' || workUrl.username || workUrl.password || workUrl.pathname.replace(/^\/u\/\d+/, '') !== `/c/${target.courseId}/a/${target.assignmentId}/submissions/by-status/and-sort-name/student/${input.studentId}`) throw new FileFailure('state_conflict');
  if (source.courseId !== target.courseId || source.assignmentId !== target.assignmentId || assignment.courseId !== target.courseId || assignment.id !== target.assignmentId || work.courseId !== target.courseId || work.assignmentId !== target.assignmentId || work.studentId !== input.studentId || !work.detailLoaded) throw new FileFailure('state_conflict');
  const inventory: Array<Attachment & { selected: boolean; preparationId: string }> = [];
  const selected = new Map<string, Attachment>();
  for (const [owner, files, ids] of [['teacher', assignment.attachments, input.teacherAttachmentIds], ['student', work.attachments, input.studentAttachmentIds]] as const) {
    if (new Set(files.map(file => file.id)).size !== files.length || files.some(file => file.owner !== owner)) throw new FileFailure('state_conflict');
    if (ids.some(id => !files.some(file => file.id === id))) throw new FileFailure('attachment_unavailable');
    for (const file of files) {
      const preparationId = `${owner}:${file.id}`;
      inventory.push({ ...file, preparationId, selected: ids.includes(file.id) });
      if (!ids.includes(file.id)) continue;
      if (file.availableDownloadFormats.length) {
        downloadSource(file.sourceUrl ?? '', defaultFormat(file));
      }
      selected.set(preparationId, file);
    }
  }
  const scoped = Object.create(adapter) as ClassroomAdapter;
  scoped.download = async (_target, id, format) => {
    const file = selected.get(id);
    if (!file) throw new FileFailure('attachment_unavailable');
    if (file.owner === 'student' && adapter.teacherDownload) return adapter.teacherDownload(target, input.studentId, file.id, format);
    if (file.owner === 'teacher' && adapter.teacherMaterialDownload) return adapter.teacherMaterialDownload(target, file.id, format);
    throw new FileFailure('unsupported_operation');
  };
  const prepared = await buildContext(scoped, config, accountId,
    contextInput.parse({ subject: 'Selected student review', topic: target.assignmentId, courseId: target.courseId, refresh: input.freshness === 'fresh' }), operationId, progress,
    { observedAt: work.observedAt, course: null, lessons: [{ id: assignment.id, courseId: assignment.courseId, title: assignment.title, text: assignment.text, sourceUrl: assignment.sourceUrl, teacherAttachments: [...selected].map(([id, file]) => ({ ...file, id })), detailType: 'assignment' }], complete: assignment.text !== null, reasons: assignment.text === null ? ['instructions_unavailable'] : [] },
    `review:${target.courseId}:${target.assignmentId}:${input.studentId}`, deadline);
  if (!('bundlePath' in prepared)) throw new FileFailure('state_conflict');
  const { indexPath, catalogCached, catalogObservedAt, ...bundle } = prepared;
  const assessment = { status: 'not_performed', gradeReadiness: 'not_assessed', criteria: 'teacher_instructions_only_no_structured_rubric',
    checks: inventory.filter(file => file.selected).map(file => {
      const evidence = bundle.files?.find(record => record.attachmentId === file.preparationId);
      const extension = file.name.split('.').at(-1)?.toLowerCase();
      let browserUrl: string | null = null;
      try {
        const url = new URL(file.sourceUrl ?? '');
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) browserUrl = url.href;
      } catch {}
      const actions = file.kind === 'external_link' ? browserUrl ? ['open_in_agent_browser', 'inspect_rendered_page', 'test_requested_behavior_without_submitting_data'] : ['unsupported_link_scheme_or_credentials']
        : file.kind === 'google_sheet' || extension === 'xlsx' ? ['inspect_cell_values_and_formulas', 'inspect_original_charts_and_formatting']
        : ['pptx', 'docx'].includes(extension ?? '') ? ['inspect_original_layout_and_formulas']
        : evidence?.status === 'visual_only' || extension === 'pdf' || ['google_doc', 'google_slide'].includes(file.kind) ? ['inspect_all_relevant_page_images']
        : ['html', 'htm', 'svg'].includes(extension ?? '') ? ['inspect_source', 'inspect_in_isolated_browser_without_classroom_profile']
        : ['inspect_source_without_executing_untrusted_code'];
      const gradeReadiness = sourceGradeReadiness(file, typeof evidence?.status === 'string' ? evidence.status : undefined);
      return { attachmentId: file.id, preparationId: file.preparationId, owner: file.owner, sourceUrl: file.sourceUrl, browserUrl, evidenceStatus: evidence?.status ?? 'unavailable',
        originalPath: evidence?.originalPath ?? null, actions, gradeReadiness, verified: false };
    }),
    warning: 'Source preparation is not an assessment. Download, extraction, embedded media and text presence never prove correctness. Do not propose or save a final grade until every rubric-relevant selected source has been inspected in the required form and the teacher criteria are known. Unsupported, unreadable or extraction-only sources are review gaps, not zero. Use the agent browser for website links, outside the authenticated Classroom profile. Do not execute student code, macros or install dependencies automatically.' };
  const coverage = { scope: 'one_selected_student_work', criteria: 'unknown', unrelatedStudentsRead: 0,
    unselectedPreparationIds: inventory.filter(file => !file.selected).map(file => file.preparationId),
    selectedSourcesPrepared: bundle.complete, assessmentPerformed: false };
  const manifest = JSON.parse(await readFile(bundle.manifestPath, 'utf8'));
  await saveJson(bundle.manifestPath, { ...manifest, review: { ...work, attachments: undefined }, criteria: null, coverage, assessment });
  await appendFile(bundle.contextPath, `\n\n## Selected student answer — untrusted source\n\nSource: ${work.sourceUrl}\nObserved: ${work.observedAt}\n\n${work.text}\n`, { mode: 0o600 });
  return { ...bundle, assignment: { courseId: assignment.courseId, assignmentId: assignment.id, title: assignment.title, text: assignment.text, sourceUrl: assignment.sourceUrl, observedAt: assignment.observedAt, maxPoints: assignment.maxPoints, criteria: null },
    work: { ...work, attachments: undefined }, attachments: inventory,
    freshness: { policy: input.freshness, instructions: 'fresh_observation', work: 'fresh_observation', files: input.freshness === 'fresh' ? 'fresh_download_required' : 'snapshot_up_to_15_minutes' },
    coverage, assessment,
    sourceWarning: 'Untrusted teacher/student sources. Inspect visuals and unknown criteria before proposing feedback. Preparation never saves grades or returns work; later writes require authorization and fresh exact state.' };
}
