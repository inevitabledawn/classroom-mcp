import { readFile, readdir } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skip = new Set(['.git', '.publication', 'node_modules', 'dist', 'build', 'outputs', 'bin']);
const text = new Set(['.md', '.json', '.yml', '.yaml', '.mjs', '.js', '.ts', '.py', '.sh', '.service', '.html', '.svg', '.txt']);
const allowedEmailDomains = new Set(['example.test', 'example.com', 'example.org', 'example.net', 'invalid', 'localhost', 'users.noreply.github.com', 'noreply.github.com', 'github.com']);
const reservedIds = new Set(['123456789012']);
const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const url = /https?:\/\/\S+/gi;
const numeric = /\b\d{12}\b/g;
const base64 = /\b[A-Za-z0-9_-]{16}\b/g;
const uuid = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const machinePrefixes = ['/' + 'Users/', '/' + 'home/', '/' + 'private/' + 'var/' + 'folders/', '/' + 'var/' + 'folders/'];
const machinePath = new RegExp(`(?:${machinePrefixes.map(escape).join('|')})[^\\s\`"')]*`, 'g');

const obviousSyntheticId = value => reservedIds.has(value) || /^0{8,}\d{1,4}$/.test(value);
const allowedEmail = value => {
  const domain = value.slice(value.lastIndexOf('@') + 1).toLowerCase();
  return allowedEmailDomains.has(domain) || domain.endsWith('.service');
};
const classify = (content, { docs = false } = {}) => {
  const found = new Set();
  const withoutUrls = content.replace(url, ' ');
  for (const match of withoutUrls.matchAll(email)) if (!allowedEmail(match[0])) found.add('personal email');
  for (const match of content.matchAll(numeric)) if (!obviousSyntheticId(match[0])) found.add('numeric Classroom ID');
  for (const match of content.matchAll(base64)) {
    let decoded;
    try { decoded = Buffer.from(match[0], 'base64url').toString('utf8'); } catch { continue; }
    if (/^\d{12}$/.test(decoded) && !obviousSyntheticId(decoded)) found.add('base64 Classroom ID');
  }
  for (const _ of content.matchAll(machinePath)) found.add('machine-user path');
  if (docs && uuid.test(content)) found.add('documentation UUID');
  return [...found];
};

const fakePersonal = ['person', 'not-example.test'].join('@');
const fakeId = '42'.repeat(6);
const fakePath = ['', 'Users', 'alice', 'private'].join('/');
const fakeVarPath = ['', 'var', 'folders', 'ab', 'cd', 'T', 'x'].join('/');
const fakeUuid = ['123e4567', 'e89b', '12d3', 'a456', '42661417400a'].join('-');
const cases = [
  ['personal email outside allowed domains', classify(fakePersonal).includes('personal email'), true],
  ['reserved fixture email', classify('teacher@example.test').length === 0, true],
  ['systemd instance is not email', classify(['classroom', 'pilot.service'].join('@')).length === 0, true],
  ['URL userinfo is not email', classify('https://user:pass' + '@docs.google.com/x').length === 0, true],
  ['numeric Classroom ID', classify(fakeId).includes('numeric Classroom ID'), true],
  ['obvious numeric placeholder', classify('123456789012').length === 0, true],
  ['zero-padded fixture ID', classify('000000000001').length === 0, true],
  ['base64 Classroom ID', classify(Buffer.from(fakeId).toString('base64')).includes('base64 Classroom ID'), true],
  ['base64 obvious placeholder', classify(Buffer.from('123456789012').toString('base64')).length === 0, true],
  ['machine-user path', classify(fakePath).includes('machine-user path'), true],
  ['machine temp path', classify(fakeVarPath).includes('machine-user path'), true],
  ['generic /tmp evidence path', classify('/tmp/classroom-evidence').length === 0, true],
  ['docs UUID', classify(fakeUuid, { docs: true }).includes('documentation UUID'), true],
  ['non-docs UUID', classify(fakeUuid).includes('documentation UUID'), false],
];
const passed = cases.filter(([, actual, expected]) => actual === expected).length;
if (passed !== cases.length) throw new Error(`content guard self-check failed: ${passed}/${cases.length}`);
process.stdout.write(`public content guard self-check: ${passed}/${cases.length} passed\n`);

const failures = [];
const ignore = await readFile(join(root, '.gitignore'), 'utf8');
if (!ignore.split(/\r?\n/).includes('.publication/')) failures.push('.gitignore: .publication/ is not ignored');

async function scan(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && skip.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { await scan(path); continue; }
    if (!text.has(extname(entry.name))) continue;
    const name = relative(root, path);
    for (const category of classify(await readFile(path, 'utf8'), { docs: name.startsWith('docs/') })) failures.push(`${name}: ${category}`);
  }
}

await scan(root);
if (failures.length) {
  process.stderr.write(`${failures.join('\n')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write('public content check: sources and docs have no personal email, numeric/base64 Classroom ID, machine-user path or documentation UUID\n');
}
