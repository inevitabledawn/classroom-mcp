import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Assignment, Attachment, ClassroomAdapter, Session } from './contracts.js';
import { configFromEnv } from './private.js';

// Synthetic sources only: safe to use in reproducible cost reports.
export function fixturePdf(pages = ['Exact source formula x > 0', '']) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, n) => `${4 + n * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const text of pages) {
    const lines = text.split('\n').flatMap(line => line.match(/.{1,80}/g) ?? ['']);
    const fontSize = Math.min(8, 240 / Math.max(1, lines.length));
    const stream = text ? `BT /F1 ${fontSize} Tf ${fontSize} TL 30 270 Td ${lines.map(line => `(${line.replace(/[\\()]/g, '\\$&')}) Tj T*`).join('\n')} ET` : '0 0 1 rg 40 40 50 50 re f';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let text = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, n) => { offsets.push(Buffer.byteLength(text)); text += `${n + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(text);
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(text);
}
export const fixturePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=', 'base64');
export const fixtureAttachment = (id = 'pdf'): Attachment => ({ id, name: `${id}.pdf`, sourceUrl: `https://drive.google.com/file/d/${id}/view`,
  owner: 'teacher', kind: 'drive_binary', mimeType: 'application/pdf', availableDownloadFormats: ['original'], unavailableReason: null });
export async function preparationFixture() {
  const root = await mkdtemp(join(tmpdir(), 'classroom-preparation-'));
  const cfg = { ...configFromEnv({}), stateDir: join(root, 'state'), downloadDir: join(root, 'downloads'), uploadRoot: join(root, 'uploads'), queueWaitMs: 1000 };
  const now = () => new Date().toISOString();
  let session: Session = { state: 'authenticated', accountId: 'synthetic-account', accountBound: true, lastAccessProof: now(), browserAvailable: true };
  let bytes: Buffer = fixturePdf();
  let delayMs = 0;
  const counts = { session: 0, courses: 0, indexes: 0, assignments: 0, downloads: 0, writes: 0 };
  const assignment: Assignment = { id: 'exact', courseId: 'course', title: 'Duplicate title', text: 'Verbatim instructions.\nKeep exercise 5 and the original formula.',
    sourceUrl: 'https://classroom.google.com/c/course/a/exact/details', observedAt: now(), type: 'assignment',
    deadline: { status: 'unavailable', rawDate: null, rawTime: null, instant: null, timezone: null }, teacherAttachments: [fixtureAttachment()],
    submission: { state: 'unknown', rawState: null, attachments: [] }, capabilities: { download: { supported: true, reason: null, verification: 'local_only' }, upload: { supported: false, reason: 'fixture', verification: 'unimplemented' }, turnIn: { supported: false, reason: 'fixture', verification: 'unimplemented' } } };
  const unexpected = async (): Promise<never> => { throw new Error('unexpected_scope'); };
  const write = async (): Promise<never> => { counts.writes++; throw new Error('unexpected_write'); };
  const list = <T>(items: T[]) => ({ items, observedAt: now(), complete: false, incompletenessReason: 'fixture_partial_index', nextPage: null });
  const adapter: ClassroomAdapter = {
    session: async () => { counts.session++; return session; }, login: unexpected, completeLogin: unexpected,
    courses: async () => { counts.courses++; return list([{ id: 'course', title: 'Synthetic course', sourceUrl: 'https://classroom.google.com/c/course', observedAt: now() }]); },
    assignments: unexpected,
    assignmentIndex: async () => { counts.indexes++; return list(['exact', 'other'].map(id => ({ id, courseId: 'course', title: assignment.title, preview: '', sourceUrl: `https://classroom.google.com/c/course/a/${id}/details`, detailType: 'assignment' as const }))); },
    assignment: async target => { counts.assignments++; if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs)); return { ...assignment, id: target.assignmentId, observedAt: now() }; },
    download: async () => { counts.downloads++; return { bytes, filename: 'pdf.pdf', contentType: 'application/pdf', status: 200 }; },
    upload: write, turnIn: write, reconcile: unexpected,
  };
  return { root, cfg, adapter, assignment, counts, setBytes: (value: Buffer) => { bytes = value; }, setSession: (value: Session) => { session = value; },
    setDelay: (value: number) => { delayMs = value; }, close: () => rm(root, { recursive: true, force: true }) };
}
