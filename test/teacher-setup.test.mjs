import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateToken } from '../dist/private.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceTeacherScript = join(root, 'plugin', 'teacher.sh');

const scratch = await mkdtemp(join(tmpdir(), 'classroom teacher test '));

try {
  // 1. Verify launcher executes from a foreign working directory and paths containing spaces
  const spaceDir = join(scratch, 'path with spaces');
  await mkdir(spaceDir, { recursive: true });
  const scriptInSpace = join(spaceDir, 'teacher.sh');
  await symlink(sourceTeacherScript, scriptInSpace);

  const envClean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLASSROOM_')));
  const isolatedState = join(scratch, 'isolated teacher state');
  const isolatedPort = String(49000 + Math.floor(Math.random() * 1000));
  const envIsolated = { ...envClean, CLASSROOM_STATE_DIR: isolatedState, CLASSROOM_PORT: isolatedPort };
  await privateToken(isolatedState);

  const versionRaw = execFileSync('/bin/sh', [scriptInSpace, 'version'], {
    cwd: tmpdir(),
    env: envIsolated,
    encoding: 'utf8',
  });
  const version = JSON.parse(versionRaw);
  assert.equal(version.role, 'teacher', 'Launcher must report role: teacher');
  assert.ok(version.version, 'Launcher must report bundle version');
  assert.ok(version.buildId, 'Launcher must report build ID');

  // 2. Verify mcp-config generation and state/port environment variable overrides
  const customState = join(scratch, 'custom teacher state dir');
  const customPort = '48888';
  const mcpConfigRaw = execFileSync('/bin/sh', [scriptInSpace, 'mcp-config'], {
    cwd: tmpdir(),
    env: { ...envClean, CLASSROOM_STATE_DIR: customState, CLASSROOM_PORT: customPort },
    encoding: 'utf8',
  });
  const mcpConfig = JSON.parse(mcpConfigRaw);
  const server = mcpConfig.mcpServers?.['classroom-local'];
  assert.ok(server, 'mcp-config must define classroom-local server');
  assert.equal(server.env?.CLASSROOM_ROLE, 'teacher', 'mcp-config must set role: teacher');
  assert.equal(server.env?.CLASSROOM_PORT, customPort, 'mcp-config must honor CLASSROOM_PORT override');
  assert.equal(server.env?.CLASSROOM_STATE_DIR, customState, 'mcp-config must honor CLASSROOM_STATE_DIR override');
  assert.ok((await stat(server.command)).isFile(), 'mcp-config command executable must exist');
  assert.ok((await stat(server.args[0])).isFile(), 'mcp-config target script must exist');

  // 3. Verify packaged layout relocation contract (node runtime inside plugin directory)
  const pkgDir = join(scratch, 'packaged-app', 'plugins', 'classroom-local');
  await mkdir(pkgDir, { recursive: true });
  await cp(sourceTeacherScript, join(pkgDir, 'teacher.sh'));
  // Create mock run.sh to verify execution delegates to run.sh when local node exists
  const mockNodeDir = join(pkgDir, 'node_modules', 'node', 'bin');
  await mkdir(mockNodeDir, { recursive: true });
  const mockNode = join(mockNodeDir, 'node');
  await cp(process.execPath, mockNode);
  await cp(join(root, 'plugin', 'run.sh'), join(pkgDir, 'run.sh'));
  await cp(join(root, 'dist'), join(pkgDir, 'dist'), { recursive: true });
  await cp(join(root, 'native'), join(pkgDir, 'native'), { recursive: true });
  await cp(join(root, 'package.json'), join(pkgDir, 'package.json'));

  const pkgVersionRaw = execFileSync('/bin/sh', [join(pkgDir, 'teacher.sh'), 'version'], {
    cwd: tmpdir(),
    env: envIsolated,
    encoding: 'utf8',
  });
  const pkgVersion = JSON.parse(pkgVersionRaw);
  assert.equal(pkgVersion.role, 'teacher', 'Relocated package launcher must report role: teacher');

  // 4. Verify client failure contracts: status needs a daemon; teacher login is non-interactive and contacts it;
  // the student flow keeps the interactive terminal requirement.
  assert.throws(
    () => execFileSync('/bin/sh', [scriptInSpace, 'status'], { cwd: tmpdir(), env: envIsolated, encoding: 'utf8' }),
    error => /daemon_unavailable/.test(error.stderr ?? error.stdout ?? ''),
    'Calling status without running daemon must fail with daemon_unavailable'
  );
  assert.throws(
    () => execFileSync('/bin/sh', [scriptInSpace, 'login'], { cwd: tmpdir(), env: envIsolated, encoding: 'utf8' }),
    error => /daemon_unavailable/.test(error.stderr ?? error.stdout ?? ''),
    'Teacher login without a running daemon must fail with daemon_unavailable'
  );
  assert.throws(
    () => execFileSync(process.execPath, [join(root, 'dist', 'cli.js'), 'login'], {
      cwd: tmpdir(), env: { ...envIsolated, CLASSROOM_ROLE: 'student' }, encoding: 'utf8',
    }),
    error => /interactive_terminal_required/.test(error.stderr ?? error.stdout ?? ''),
    'Student login must still require an interactive terminal'
  );

  console.log('Teacher setup execution contracts (spaces, foreign cwd, overrides, relocation, daemon dependency) passed.');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
