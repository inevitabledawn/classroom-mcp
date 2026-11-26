import { chmod, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeIdentity } from '../dist/runtime.js';
import { replaceDirectory } from './replace-directory.mjs';

if (process.platform !== 'darwin') throw new Error('teacher_mac_package_requires_macos');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const build = join(root, 'build');
const name = `classroom-teacher-darwin-${process.arch}`;
const temp = await mkdtemp(join(build, '.teacher-package-'));
try {
  const target = join(temp, name);
  await cp(join(build, 'codex-plugin'), target, { recursive: true, dereference: true });
  const plugin = join(target, 'plugins', 'classroom-local');
  await chmod(join(plugin, 'teacher.sh'), 0o755);
  const mcp = { mcpServers: { 'classroom-local': { command: '/bin/sh', args: ['./teacher.sh', 'mcp'], cwd: '.' } } };
  await writeFile(join(plugin, '.mcp.json'), JSON.stringify(mcp, null, 2) + '\n');
  const rootMcp = { mcpServers: { 'classroom-local': { command: '/bin/sh', args: ['./plugins/classroom-local/teacher.sh', 'mcp'], cwd: '.' } } };
  await writeFile(join(target, '.mcp.json'), JSON.stringify(rootMcp, null, 2) + '\n');
  const identity = await runtimeIdentity();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('CLASSROOM_')));
  const run = command => JSON.parse(execFileSync('/bin/sh', [join(plugin, 'teacher.sh'), command], { cwd: '/', env, encoding: 'utf8' }));
  assert.deepEqual(run('version'), { ...identity, role: 'teacher' });
  const connection = run('mcp-config').mcpServers['classroom-local'];
  assert.equal(connection.env.CLASSROOM_ROLE, 'teacher');
  assert.equal(connection.env.CLASSROOM_PORT, '47232');
  await cp(join(root, 'docs', 'TEACHER_START.md'), join(target, 'START_HERE.md'));
  await cp(join(root, 'docs', 'REVIEW_SUPPORT.md'), join(target, 'REVIEW_SUPPORT.md'));
  await cp(join(root, 'docs', 'LOCAL_GUIDE.md'), join(target, 'LOCAL_GUIDE.md'));
  await mkdir(join(target, 'skills'), { recursive: true });
  await cp(join(root, 'plugin', 'skills', 'classroom'), join(target, 'skills', 'classroom'), { recursive: true });
  await writeFile(join(target, 'BUILD.json'), JSON.stringify({ ...identity, platform: process.platform, architecture: process.arch, createdAt: new Date().toISOString(),
    verification: 'See REVIEW_SUPPORT.md. Local fixture verification is not teacher-account acceptance.' }, null, 2) + '\n');
  const destination = join(build, name);
  await replaceDirectory(target, destination);
  const archive = join(temp, `${name}.zip`);
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', '--norsrc', '--noextattr', destination, archive]);
  const digest = createHash('sha256').update(await readFile(archive)).digest('hex');
  const published = join(build, `${name}.zip`);
  await rename(archive, published);
  await writeFile(`${published}.sha256`, `${digest}  ${name}.zip\n`);
  process.stdout.write(`${published}\nSHA-256: ${digest}\n`);
} finally {
  await rm(temp, { recursive: true, force: true });
}
