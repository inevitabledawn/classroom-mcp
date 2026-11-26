import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath, unlink } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Attachment, DownloadData } from './contracts.js';
import { secureDirectory } from './private.js';

export class FileFailure extends Error { constructor(public code: string) { super(code); } }
const within = (root: string, path: string) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); };
export async function snapshotUpload(root: string, rel: string, privateDir: string, limit: number) {
  if (isAbsolute(rel) || !rel || rel.split(/[\\/]/).every(part => part !== '..') === false || rel.includes('\\') || rel.includes('\0')) throw new FileFailure('invalid_path');
  if ((await lstat(root)).isSymbolicLink()) throw new FileFailure('invalid_path');
  const absoluteRoot = await realpath(root);
  const path = resolve(absoluteRoot, rel);
  if (!within(absoluteRoot, path)) throw new FileFailure('invalid_path');
  let cursor = absoluteRoot;
  for (const part of relative(absoluteRoot, path).split(sep)) {
    cursor = join(cursor, part);
    const info = await lstat(cursor);
    if (info.isSymbolicLink()) throw new FileFailure('invalid_path');
  }
  const info = await lstat(path);
  if (!info.isFile() || info.size > limit) throw new FileFailure(info.size > limit ? 'file_too_large' : 'invalid_file');
  const source = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const start = await source.stat();
    if (!start.isFile() || start.dev !== info.dev || start.ino !== info.ino || !within(absoluteRoot, await realpath(path))) throw new FileFailure('source_changed');
    await secureDirectory(privateDir);
    const snapshotPath = join(privateDir, `${randomUUID()}.upload`);
    const output = await open(snapshotPath, 'wx', 0o600);
    let size = 0;
    const hash = createHash('sha256');
    try {
      const buffer = Buffer.alloc(64 * 1024);
      for (;;) {
        const current = await lstat(path);
        if (current.dev !== start.dev || current.ino !== start.ino || !within(absoluteRoot, await realpath(path))) throw new FileFailure('source_changed');
        const { bytesRead } = await source.read(buffer, 0, buffer.length);
        if (!bytesRead) break;
        size += bytesRead;
        if (size > limit) throw new FileFailure('file_too_large');
        hash.update(buffer.subarray(0, bytesRead));
        let written = 0;
        while (written < bytesRead) {
          const chunk = await output.write(buffer, written, bytesRead - written);
          if (chunk.bytesWritten === 0) throw new FileFailure('snapshot_write_failed');
          written += chunk.bytesWritten;
        }
      }
      const end = await source.stat();
      const now = await lstat(path);
      if (end.size !== start.size || end.mtimeMs !== start.mtimeMs || now.dev !== start.dev || now.ino !== start.ino || !within(absoluteRoot, await realpath(path))) throw new FileFailure('source_changed');
      await output.sync();
    } catch (error) { await output.close(); await unlink(snapshotPath); throw error; }
    await output.close();
    return { path: snapshotPath, name: basename(path), sha256: hash.digest('hex'), size };
  } finally { await source.close(); }
}
export function defaultFormat(attachment: Attachment): 'original' | 'pdf' | 'xlsx' {
  if (attachment.kind === 'google_sheet') return 'xlsx';
  return ['google_doc', 'google_sheet', 'google_slide'].includes(attachment.kind) ? 'pdf' : 'original';
}
export function safeFilename(name: string): string {
  const safe = basename(name).replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '_').replace(/^\.+$/, '_').slice(0, 180);
  return safe || 'attachment';
}
export async function publishDownload(data: DownloadData, attachment: Attachment, format: string, directory: string, maxBytes = 100 * 1024 * 1024) {
  if (data.status === null ? data.browserDownloadCompleted !== true : data.status < 200 || data.status >= 300) throw new FileFailure('download_http_error');
  if (data.bytes.byteLength === 0 || data.bytes.byteLength > maxBytes) throw new FileFailure('invalid_download_size');
  const bytes = Buffer.from(data.bytes);
  const beginning = bytes.subarray(0, 4096).toString('utf8').trimStart().toLowerCase();
  const html = beginning.startsWith('<!doctype html') || beginning.startsWith('<html');
  const htmlExpected = format === 'original' && (attachment.kind === 'html' || attachment.mimeType === 'text/html');
  const responseType = data.contentType?.split(';', 1)[0]?.trim().toLowerCase();
  const plainExpected = format === 'original' && attachment.mimeType === 'text/plain';
  if (!htmlExpected && (responseType === 'text/html' || (responseType === 'text/plain' && !plainExpected))) throw new FileFailure('download_login_or_error');
  if (html && (!htmlExpected || !data.browserDownloadCompleted && /accounts\.google\.com|<form[^>]+(?:password|signin|login)|<title>\s*(?:sign in|access denied|error)/i.test(beginning))) throw new FileFailure('download_login_or_error');
  const expectedFormat = format === 'original' ? attachment.mimeType === 'application/pdf' ? 'pdf' : attachment.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ? 'docx' : attachment.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ? 'xlsx' : attachment.mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ? 'pptx' : 'original' : format;
  if (expectedFormat === 'pdf' && !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new FileFailure('invalid_pdf');
  if (format === 'original' && attachment.mimeType === 'image/png' && !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new FileFailure('invalid_png');
  if (format === 'original' && attachment.mimeType === 'image/jpeg' && (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9)) throw new FileFailure('invalid_jpeg');
  if (['docx', 'xlsx', 'pptx'].includes(expectedFormat)) {
    const expected = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' }[expectedFormat as 'docx' | 'xlsx' | 'pptx'];
    if (!bytes.subarray(0, 4).equals(Buffer.from('PK\x03\x04')) || !bytes.includes(Buffer.from('[Content_Types].xml')) || !bytes.includes(Buffer.from(expected))) throw new FileFailure('invalid_ooxml');
  }
  await secureDirectory(directory);
  const originalFilename = attachment.name;
  const sanitized = safeFilename(originalFilename);
  const suffix = format === 'original' ? '' : `.${format}`;
  const base = suffix && !sanitized.toLowerCase().endsWith(suffix) ? `${sanitized.replace(/\.[^.]+$/, '')}${suffix}` : sanitized;
  const temp = join(directory, `.${randomUUID()}.tmp`);
  const file = await open(temp, 'wx', 0o600);
  try { await file.writeFile(bytes); await file.sync(); } catch (error) { await file.close(); await unlink(temp); throw error; }
  await file.close();
  let destination = '';
  for (let n = 0; n < 1000; n++) {
    const dot = base.lastIndexOf('.');
    const candidate = join(directory, n ? dot > 0 ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})` : base);
    try {
      await import('node:fs/promises').then(fs => fs.link(temp, candidate));
      destination = candidate; break;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') { await unlink(temp); throw error; } }
  }
  await unlink(temp);
  if (!destination) throw new FileFailure('download_name_exhausted');
  const folder = await open(directory, 'r');
  try { await folder.sync(); } finally { await folder.close(); }
  return { path: destination, originalFilename, localFilename: basename(destination), sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
}
