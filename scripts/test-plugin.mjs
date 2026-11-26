import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createService } from '../dist/service.js';
import { privateToken } from '../dist/private.js';
import { replaceDirectory } from './replace-directory.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = await mkdtemp(join(tmpdir(), 'classroom plugin test '));
const packageRoot = join(scratch, 'moved package');
const plugin = join(packageRoot, 'plugins', 'classroom-local');
let app;
let client;
try {
  const old = join(scratch, 'old package');
  const staged = join(scratch, 'staged package');
  await mkdir(old);
  await mkdir(staged);
  await writeFile(join(old, 'marker'), 'previous');
  await writeFile(join(staged, 'marker'), 'new');
  await assert.rejects(replaceDirectory(staged, old, async (from, to) => {
    if (from === staged && to === old) throw new Error('simulated_promotion_failure');
    await rename(from, to);
  }), /simulated_promotion_failure/);
  assert.equal(await readFile(join(old, 'marker'), 'utf8'), 'previous');
  assert.equal(await readFile(join(staged, 'marker'), 'utf8'), 'new');

  await cp(join(root, 'build', 'codex-plugin'), packageRoot, { recursive: true, dereference: true });
  const catalog = JSON.parse(await readFile(join(packageRoot, '.agents', 'plugins', 'marketplace.json'), 'utf8'));
  assert.equal(catalog.plugins[0].source.path, './plugins/classroom-local');
  assert.equal(JSON.parse(await readFile(join(plugin, '.codex-plugin', 'plugin.json'), 'utf8')).mcpServers, './.mcp.json');
  const pdfCommand = process.platform === 'linux' ? '/usr/bin/python3' : join(plugin, 'native', 'bin', 'extract-pdf');
  const pdfArgs = process.platform === 'linux' ? [join(plugin, 'native', 'extract-pdf.py')] : [];
  assert.equal((await stat(process.platform === 'linux' ? pdfArgs[0] : pdfCommand)).isFile(), true);
  assert.equal((await stat(join(plugin, 'native', 'extract-office.py'))).isFile(), true);
  if (process.platform === 'darwin') assert.equal((await stat(join(plugin, 'native', 'bin', 'extract-image'))).isFile(), true);
  await assert.rejects(promisify(execFile)(pdfCommand, [...pdfArgs, join(scratch, 'missing.pdf'), scratch]), error => /pdf_extraction_failed/.test(error.stderr ?? ''));
  const office = join(scratch, 'portable.docx');
  const extracted = join(scratch, 'extracted'); await mkdir(extracted);
  await promisify(execFile)('/usr/bin/python3', ['-c', 'import zipfile,sys\nwith zipfile.ZipFile(sys.argv[1],"w") as z:\n z.writestr("word/document.xml",\'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>portable extractor</w:t></w:r></w:p></w:document>\')', office]);
  await promisify(execFile)('/usr/bin/python3', [join(plugin, 'native', 'extract-office.py'), office, extracted], { cwd: '/' });
  assert.equal(JSON.parse(await readFile(join(extracted, 'extraction.json'), 'utf8')).units[0].text, 'portable extractor');
  await assert.rejects(stat(join(plugin, 'profile')));
  await assert.rejects(stat(join(plugin, 'token')));
  const help = await promisify(execFile)('/bin/sh', [join(plugin, 'run.sh'), 'help'], { cwd: '/' });
  assert.match(help.stdout, /Usage: classroom/);

  const config = { stateDir: join(scratch, 'private state'), uploadRoot: join(scratch, 'uploads'), downloadDir: join(scratch, 'downloads'),
    port: 49000 + Math.floor(Math.random() * 1000), maxUploadBytes: 100, queueLimit: 4, queueWaitMs: 1000 };
  const unavailable = async () => { throw new Error('unexpected_browser_use'); };
  const fake = { session: async () => ({ state: 'unknown', accountId: null, accountBound: false, lastAccessProof: null,
    browserAvailable: true, reason: 'classroom_inspection_required' }), login: unavailable, completeLogin: unavailable,
    courses: unavailable, assignments: unavailable, assignment: unavailable, download: unavailable,
    upload: unavailable, turnIn: unavailable, reconcile: unavailable };
  app = await createService(fake, config, await privateToken(config.stateDir));
  await app.listen({ host: '127.0.0.1', port: config.port });
  client = new Client({ name: 'plugin-package-test', version: '1' });
  await client.connect(new StdioClientTransport({ command: '/bin/sh', args: [join(plugin, 'run.sh'), 'mcp'],
    cwd: '/', env: { ...process.env, CLASSROOM_ROLE: 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) }, stderr: 'pipe' }));
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 15);
  assert.ok(tools.every(tool => !tool.name.startsWith('teacher_')));
  assert.equal(tools.find(tool => tool.name === 'turn_in').annotations.destructiveHint, true);
  const health = await client.callTool({ name: 'health', arguments: {} });
  assert.equal(JSON.parse(health.content[0].text).status, 'ok');
  assert.ok(tools.some(tool => tool.name === 'resolve_assignment'));
  await client.close(); await app.close();
  app = await createService(fake, { ...config, role: 'teacher' }, await privateToken(config.stateDir));
  await app.listen({ host: '127.0.0.1', port: config.port });
  client = new Client({ name: 'teacher-plugin-package-test', version: '1' });
  await client.connect(new StdioClientTransport({ command: '/bin/sh', args: [join(plugin, 'run.sh'), 'mcp'], cwd: '/',
    env: { ...process.env, CLASSROOM_ROLE: 'teacher', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) }, stderr: 'pipe' }));
  const teacherTools = (await client.listTools()).tools;
  assert.equal(teacherTools.length, 14);
  assert.ok(teacherTools.some(tool => tool.name === 'prepare_review'));
  assert.ok(!teacherTools.some(tool => ['prepare_assignment', 'resolve_assignment', 'upload', 'upcoming'].includes(tool.name)));
  assert.doesNotMatch(client.getInstructions() ?? '', /Use upcoming|Upload relativePath/);
  assert.equal(JSON.parse((await client.callTool({ name: 'health', arguments: {} })).content[0].text).role, 'teacher');
  assert.ok(teacherTools.find(tool => tool.name === 'teacher_download').inputSchema.properties.format);
  await client.close();
  client = new Client({ name: 'teacher-wrapper-test', version: '1' });
  await client.connect(new StdioClientTransport({ command: '/bin/sh', args: [join(plugin, 'teacher.sh'), 'mcp'], cwd: '/',
    env: { CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) }, stderr: 'pipe' }));
  assert.equal(JSON.parse((await client.callTool({ name: 'health', arguments: {} })).content[0].text).role, 'teacher');
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'prepare_review'));
  process.stdout.write('Plugin package: moved runtime, CLI, both role discoveries and matching REST identity passed.\n');
} finally {
  await client?.close();
  await app?.close();
  await rm(scratch, { recursive: true, force: true });
}
