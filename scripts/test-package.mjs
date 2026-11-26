import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const expectedNativeArch = process.env.CLASSROOM_NATIVE_ARCH ?? (process.arch === 'x64' ? 'x86_64' : process.arch);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const temp = await mkdtemp(join(tmpdir(), 'classroom-package-'));
const freePort = () => new Promise((done, fail) => {
  const server = createServer().once('error', fail);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)); });
});
const waitFor = async (check, label, timeout = 15_000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { return await check(); } catch {}
    await new Promise(done => setTimeout(done, 200));
  }
  throw new Error(`${label}_timeout`);
};
const daemonHealth = (stateDir, port, label = 'daemon_health') => waitFor(async () => {
  const token = (await readFile(join(stateDir, 'token'), 'utf8')).trim();
  const response = await fetch(`http://127.0.0.1:${port}/health`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(1_000),
  });
  if (!response.ok) throw new Error(`health_${response.status}`);
  return response.json();
}, label);
const stop = async child => {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([new Promise(done => child.once('exit', done)), new Promise(done => setTimeout(done, 5_000))]);
  if (child.exitCode === null) child.kill('SIGKILL');
};

const allowed = [
  /^package\.json$/, /^README\.md$/, /^LICENSE$/,
  /^dist\/[^/]+\.js$/,
  /^native\/[^/]+\.(py|swift)$/,
  /^native\/bin\/[^/]+(\.sha256)?$/,
];
const text = /\.(js|json|md|py|swift|sha256)$/;
const secret = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(gh[pousr]_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{20,}|ya29\.[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{30,})/;
const required = [
  'package.json', 'README.md', 'LICENSE', 'dist/cli.js', 'dist/mcp.js', 'dist/daemon.js', 'dist/mcp-server.js',
  'native/extract-pdf.py', 'native/extract-office.py', 'native/extract-pdf.swift', 'native/extract-image.swift',
];

try {
  assert.equal(pkg.private, undefined, 'package must not be private');
  assert.equal(pkg.name, 'classroom-mcp');
  assert.equal(pkg.bin['classroom-mcp'], 'dist/cli.js');
  assert.equal(pkg.bin['classroom-local'], 'dist/cli.js');
  assert.equal(pkg.repository.url, 'git+https://github.com/inevitabledawn/classroom-mcp.git');
  assert.equal(pkg.license, 'AGPL-3.0-only');
  assert.match(await readFile(join(root, 'dist', 'cli.js'), 'utf8'), /^#!\/usr\/bin\/env node\n/);
  const readme = await readFile(join(root, 'README.md'), 'utf8');
  assert.doesNotMatch(readme, /\]\((?:docs|src|plugin|scripts|ops)\//, 'README has a relative repository link');
  assert.doesNotMatch(readme, /bundled Classroom skill/i, 'README claims the skill is bundled in the npm package');
  assert.match(readme, /Apple Silicon only/, 'README must disclose the npm arm64-only support');

  const packed = JSON.parse((await exec(npm, ['pack', '--json', '--pack-destination', temp], { cwd: root, maxBuffer: 4 * 1024 * 1024 })).stdout)[0];
  const files = packed.files.map(file => file.path);
  for (const path of required) assert.ok(files.includes(path), `missing ${path}`);
  if (process.platform === 'darwin') {
    assert.ok(['arm64', 'x86_64'].includes(expectedNativeArch), `unexpected native arch ${expectedNativeArch}`);
    for (const path of ['native/bin/extract-pdf', 'native/bin/extract-image']) {
      assert.ok(files.includes(path), `missing ${path}`);
      assert.ok(packed.files.find(file => file.path === path).mode & 0o100, `${path} is not executable`);
      const binary = join(root, path);
      const kind = (await exec('file', [binary])).stdout;
      assert.match(kind, new RegExp(`Mach-O 64-bit executable ${expectedNativeArch}`), `${path} is not ${expectedNativeArch}`);
      const minos = /minos (\d+(?:\.\d+){1,2})/.exec((await exec('otool', ['-l', binary])).stdout)?.[1];
      assert.equal(Number(minos), 13.5, `${path} minos ${minos}`);
    }
  }
  for (const path of files) {
    assert.ok(allowed.some(pattern => pattern.test(path)), `unexpected packed file ${path}`);
    assert.ok(!/(^|\/)(node_modules|src|test|docs|plugin|ops|scripts)\//.test(path), `private or source path packed: ${path}`);
    assert.ok(!/(\.test\.js|-fixture\.js|package-lock\.json)$/.test(path), `test artifact packed: ${path}`);
    if (text.test(path)) assert.doesNotMatch(await readFile(join(root, path), 'utf8'), secret, `secret-like content in ${path}`);
  }
  assert.ok(packed.unpackedSize < 5 * 1024 * 1024, `unexpected package size ${packed.unpackedSize}`);

  const archive = join(temp, packed.filename);
  const prefix = join(temp, 'install');
  await mkdir(prefix, { recursive: true });
  await writeFile(join(prefix, 'package.json'), '{"name":"package-smoke","private":true}');
  const env = { ...process.env, CLASSROOM_ROLE: 'student', CLASSROOM_PORT: String(await freePort()), CLASSROOM_STATE_DIR: join(temp, 'state'),
    PATH: `${dirname(process.execPath)}:${process.env.PATH}` };
  // The conflicting fastify@4 makes npm nest classroom-mcp's fastify@5 while its other deps stay hoisted.
  await exec(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', prefix, archive, 'fastify@4.28.1'], { timeout: 300_000, maxBuffer: 8 * 1024 * 1024 });
  const packageRoot = await realpath(join(prefix, 'node_modules', 'classroom-mcp'));
  const bin = join(prefix, 'node_modules', '.bin', 'classroom-mcp');
  const legacyBin = join(prefix, 'node_modules', '.bin', 'classroom-local');
  assert.equal(JSON.parse(await readFile(join(packageRoot, 'node_modules', 'fastify', 'package.json'), 'utf8')).version, '5.12.7', 'conflict install did not nest fastify@5');
  assert.equal(JSON.parse(await readFile(join(prefix, 'node_modules', 'fastify', 'package.json'), 'utf8')).version, '4.28.1', 'conflict install did not hoist fastify@4');

  const version = JSON.parse((await exec(bin, ['version'], { cwd: '/', env })).stdout);
  assert.deepEqual({ version: version.version, role: version.role }, { version: pkg.version, role: 'student' });
  assert.match(version.buildId, /^[a-f0-9]{64}$/);
  assert.equal(JSON.parse((await exec(legacyBin, ['version'], { cwd: '/', env })).stdout).version, pkg.version);
  if (process.platform === 'darwin') {
    await assert.rejects(exec(join(packageRoot, 'native', 'bin', 'extract-pdf'), [], { cwd: '/' }), error => error.stderr.includes('pdf_extraction_failed'));
  }
  const connection = JSON.parse((await exec(bin, ['mcp-config'], { cwd: '/', env })).stdout).mcpServers['classroom-local'];
  assert.deepEqual(connection.args, [join(packageRoot, 'dist', 'mcp.js')]);
  assert.deepEqual(connection.env, { CLASSROOM_ROLE: 'student', CLASSROOM_STATE_DIR: env.CLASSROOM_STATE_DIR, CLASSROOM_PORT: env.CLASSROOM_PORT });

  if (process.platform === 'darwin') {
    const home = join(temp, 'home');
    await exec(bin, ['service', 'install'], { cwd: '/', env: { ...env, HOME: home } });
    const plist = await readFile(join(home, 'Library', 'LaunchAgents', 'local.classroom.daemon.plist'), 'utf8');
    assert.ok(plist.includes(process.execPath), 'service did not use the running Node');
    const staged = (await readdir(env.CLASSROOM_STATE_DIR)).find(name => name.startsWith('service-app-'));
    assert.ok(staged, 'staged service app missing');
    for (const dependency of ['zod', 'jose', 'playwright', '@modelcontextprotocol/client', '@modelcontextprotocol/server']) {
      await readFile(join(env.CLASSROOM_STATE_DIR, staged, 'node_modules', dependency, 'package.json'));
    }
    assert.equal(JSON.parse(await readFile(join(env.CLASSROOM_STATE_DIR, staged, 'node_modules', 'fastify', 'package.json'), 'utf8')).version, '5.12.7');
    const serviceDaemon = spawn(process.execPath, [join(env.CLASSROOM_STATE_DIR, staged, 'dist', 'daemon.js')], { cwd: '/', env, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      assert.equal((await daemonHealth(env.CLASSROOM_STATE_DIR, env.CLASSROOM_PORT, 'staged_daemon_health')).status, 'ok');
    } finally { await stop(serviceDaemon); }
  }

  const mcp = spawn(process.execPath, [join(packageRoot, 'dist', 'mcp.js')], { cwd: '/', env, stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    const lines = createInterface({ input: mcp.stdout }).on('line', line => {
      const message = JSON.parse(line);
      if (message.id === 1) {
        mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
        mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
      }
      if (message.id === 2) {
        const names = message.result.tools.map(tool => tool.name);
        assert.ok(names.includes('health') && names.includes('prepare_assignment'), 'student tools missing');
        assert.ok(!names.includes('teacher_courses'), 'teacher tools exposed to student role');
        mcp.emit('verified');
      }
    });
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'package-smoke', version: '1' } } })}\n`);
    await Promise.race([new Promise((done, fail) => { mcp.once('verified', done); mcp.once('exit', code => fail(new Error(`mcp_exit_${code}`))); }), new Promise((_, fail) => setTimeout(() => fail(new Error('mcp_timeout')), 15_000))]);
    lines.close();
  } finally { await stop(mcp); }

  const daemon = spawn(process.execPath, [join(packageRoot, 'dist', 'daemon.js')], { cwd: '/', env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const health = await daemonHealth(env.CLASSROOM_STATE_DIR, env.CLASSROOM_PORT);
    assert.equal(health.status, 'ok');
    assert.equal(health.role, 'student');
    assert.equal(health.version, pkg.version);
  } finally { await stop(daemon); }

  process.stdout.write(`package ${pkg.name}@${pkg.version}: ${files.length} files, ${packed.size} bytes packed, ${packed.unpackedSize} bytes unpacked\n`);
  process.stdout.write(`installed smoke: version, mcp-config${process.platform === 'darwin' ? ', service install' : ''}, stdio tools/list, daemon health OK\n`);
} finally {
  await rm(temp, { recursive: true, force: true });
}
