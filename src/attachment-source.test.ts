import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadSource, googleFileSource } from './attachment-source.js';
import { cardAttachment } from './browser.js';
import { defaultFormat } from './files.js';
import { sourceIdentity } from './context.js';

test('native exports validate canonical Google identity and preserve only access selectors', () => {
  const source = 'https://docs.google.com/presentation/d/slides/edit?authuser=2&resourcekey=key-1&redirect=https://evil.test';
  assert.equal(downloadSource(source, 'pdf').url, 'https://docs.google.com/presentation/d/slides/export/pdf?authuser=2&resourcekey=key-1');
  assert.equal(downloadSource(source, 'pptx').direct, true);
  assert.equal(downloadSource('https://drive.google.com/file/d/file/view?resourcekey=key', 'original').direct, false);
  assert.throws(() => downloadSource(source, 'xlsx'), { code: 'unsupported_operation' });
  for (const value of ['http://docs.google.com/document/d/id/edit', 'https://user:pass@docs.google.com/document/d/id/edit', 'https://docs.google.com:8443/document/d/id/edit', 'https://docs.google.com.evil.test/document/d/id/edit', 'https://docs.google.com/document/d/id%2fother/edit', 'https://docs.google.com/document/d/id/edit/evil', 'file:///etc/passwd']) {
    assert.equal(googleFileSource(value), null);
    assert.throws(() => downloadSource(value, 'pdf'), { code: 'invalid_source_url' });
  }
});

test('attachment classification offers safe originals and native exports without granting student upload capabilities', () => {
  for (const name of ['solution.py', 'index.html', 'report.xlsx', 'project.zip', 'unknown.custom']) {
    const card = { id: 'card', name, url: 'https://drive.google.com/file/d/source/view' };
    assert.deepEqual(cardAttachment(card, 'teacher')!.availableDownloadFormats, ['original']);
    assert.deepEqual(cardAttachment(card, 'student')!.availableDownloadFormats, []);
  }
  const sheet = cardAttachment({ id: 'card', name: 'Таблиця', url: 'https://docs.google.com/spreadsheets/u/2/d/sheet/edit' }, 'teacher')!;
  assert.equal(sheet.kind, 'google_sheet');
  assert.equal(defaultFormat(sheet), 'xlsx');
  assert.deepEqual(sheet.availableDownloadFormats, ['xlsx', 'pdf']);
  assert.equal(cardAttachment({ id: 'bad', name: 'bad', url: 'not a url' }, 'teacher')!.kind, 'unknown');
  assert.equal(sourceIdentity(cardAttachment({ id: 'bad', name: 'bad', url: 'not a url' }, 'teacher')!), 'attachment:bad');
});
