import { FileFailure } from './files.js';

export type DownloadFormat = 'original' | 'pdf' | 'docx' | 'xlsx' | 'pptx';

export function googleFileSource(value: string | null) {
  if (!value) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const binary = url.origin === 'https://drive.google.com' && url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]+)\/view$/);
  if (binary) return { type: 'binary' as const, id: binary[1], url, formats: ['original'] as DownloadFormat[] };
  const native = url.origin === 'https://docs.google.com' && url.pathname.match(/^\/(document|presentation|spreadsheets)\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)(?:\/(?:edit|view|preview))?\/?$/);
  if (!native) return null;
  const type = native[1] as 'document' | 'presentation' | 'spreadsheets';
  return { type, id: native[2], url, formats: (type === 'document' ? ['pdf', 'docx'] : type === 'presentation' ? ['pdf', 'pptx'] : ['xlsx', 'pdf']) as DownloadFormat[] };
}

export function downloadSource(value: string, format: DownloadFormat) {
  const source = googleFileSource(value);
  if (!source) throw new FileFailure('invalid_source_url');
  if (!source.formats.includes(format)) throw new FileFailure('unsupported_operation');
  if (source.type === 'binary') return { url: source.url.href, direct: false };
  const url = new URL(`https://docs.google.com/${source.type}/d/${source.id}/export${source.type === 'presentation' ? `/${format}` : ''}`);
  if (source.type !== 'presentation') url.searchParams.set('format', format);
  // Preserve only Google access selectors, never arbitrary source query parameters.
  for (const key of ['authuser', 'resourcekey']) {
    const value = source.url.searchParams.get(key);
    if (value && /^[A-Za-z0-9_-]{1,200}$/.test(value)) url.searchParams.set(key, value);
  }
  return { url: url.href, direct: true };
}

export const textExtensions = new Set(['txt', 'md', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'css', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'ipynb', 'c', 'cpp', 'h', 'hpp', 'java', 'cs', 'pas', 'sql', 'sh', 'yaml', 'yml', 'tex', 'svg']);
