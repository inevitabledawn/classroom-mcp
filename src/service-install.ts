import { cp, lstat, mkdir, open, readFile, realpath, rename, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { secureDirectory, type Config } from './private.js';

const exec = promisify(execFile);
export const serviceLabel = 'local.classroom.daemon';
const xml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
const string = (value: string) => `<string>${xml(value)}</string>`;
export function renderPlist(node: string, entry: string, logDir: string, config: Config): string {
  const args = [node, entry].map(string).join('');
  const env = { CLASSROOM_ROLE: config.role ?? 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port), CLASSROOM_UPLOAD_ROOT: config.uploadRoot,
    CLASSROOM_DOWNLOAD_DIR: config.downloadDir, CLASSROOM_MAX_UPLOAD_BYTES: String(config.maxUploadBytes) };
  const vars = Object.entries(env).map(([key, value]) => `<key>${key}</key>${string(value)}`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key>${string(serviceLabel)}<key>ProgramArguments</key><array>${args}</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>EnvironmentVariables</key><dict>${vars}</dict><key>StandardOutPath</key>${string(join(logDir, 'stdout.log'))}<key>StandardErrorPath</key>${string(join(logDir, 'stderr.log'))}</dict></plist>\n`;
}
export function installPaths(config: Config, home = homedir()) {
  return { plist: join(home, 'Library', 'LaunchAgents', `${serviceLabel}.plist`), logDir: join(config.stateDir, 'logs') };
}
type PackageManifest = { name?: string; version?: string; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string> };
const inside = (path: string, root: string) => path === root || path.startsWith(`${root}${sep}`);
const dependencyNames = (manifest: PackageManifest) => [...new Set([...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.optionalDependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})])];
const isDirectory = (path: string) => stat(path).then(info => info.isDirectory(), () => false);
async function resolvePackage(from: string, name: string): Promise<string | null> {
  for (let directory = from; ; directory = dirname(directory)) {
    if (basename(directory) !== 'node_modules') {
      const candidate = join(directory, 'node_modules', name);
      if (await isDirectory(candidate)) return candidate;
    }
    if (dirname(directory) === directory) return null;
  }
}
async function stageDependencies(sourceRoot: string, destination: string) {
  const local = join(sourceRoot, 'node_modules');
  const mounted: { real: string; staged: string }[] = [];
  if (await isDirectory(local)) {
    await cp(local, destination, { recursive: true, dereference: true });
    mounted.push({ real: await realpath(local), staged: destination });
  } else if (basename(dirname(sourceRoot)) !== 'node_modules') {
    throw new Error('node_modules_missing');
  }
  const manifest = async (directory: string) => JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')) as PackageManifest;
  const samePackage = async (left: string, right: string) => {
    try {
      const [a, b] = await Promise.all([manifest(left), manifest(right)]);
      return a.name === b.name && a.version === b.version;
    } catch { return false; }
  };
  const stagedPath = (real: string, scope: { real: string; staged: string }[]) => {
    for (const mount of scope) if (inside(real, mount.real)) return join(mount.staged, relative(mount.real, real));
    for (const mount of mounted) if (inside(real, mount.real)) return join(mount.staged, relative(mount.real, real));
    return null;
  };
  const visited = new Set<string>();
  const visit = async (directory: string, target: string, scope: { real: string; staged: string }[]) => {
    const real = await realpath(directory);
    const key = `${real}\0${target}`;
    if (visited.has(key)) return;
    visited.add(key);
    const current = [{ real, staged: target }, ...scope];
    const manifest = await readFile(join(real, 'package.json'), 'utf8').then(value => JSON.parse(value) as PackageManifest);
    for (const dependency of dependencyNames(manifest)) {
      const resolved = await resolvePackage(real, dependency);
      if (!resolved) {
        if (manifest.dependencies?.[dependency]) throw new Error(`dependency_missing:${dependency}`);
        continue;
      }
      const resolvedReal = await realpath(resolved);
      let dependencyTarget = stagedPath(resolvedReal, current);
      if (!dependencyTarget) {
        const top = join(destination, dependency);
        if (!(await isDirectory(top))) {
          await mkdir(dirname(top), { recursive: true });
          await cp(resolvedReal, top, { recursive: true, dereference: true });
          mounted.push({ real: resolvedReal, staged: top });
          dependencyTarget = top;
        } else if (await samePackage(top, resolvedReal)) {
          dependencyTarget = top;
        } else {
          // Keep the conflicting version under its requester instead of flattening the wrong version at the top.
          const nested = join(target, 'node_modules', dependency);
          if (await isDirectory(nested)) {
            if (!(await samePackage(nested, resolvedReal))) throw new Error(`dependency_conflict:${dependency}`);
          } else {
            await mkdir(dirname(nested), { recursive: true });
            await cp(resolvedReal, nested, { recursive: true, dereference: true });
          }
          dependencyTarget = nested;
        }
      }
      await visit(resolved, dependencyTarget, current);
    }
  };
  await visit(sourceRoot, dirname(destination), []);
}
export async function stageService(config: Config, sourceRoot: string, home = homedir()) {
  const paths = installPaths(config, home);
  await secureDirectory(config.stateDir);
  await secureDirectory(paths.logDir);
  await mkdir(dirname(paths.plist), { recursive: true });
  try { await lstat(paths.plist); throw new Error('service_already_installed'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  for (const name of ['stdout.log', 'stderr.log']) {
    const path = join(paths.logDir, name);
    try { const file = await open(path, 'wx', 0o600); await file.close(); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const info = await lstat(path);
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error('unsafe_service_log');
  }
  const temp = join(config.stateDir, `.service-${randomUUID()}`);
  const app = join(config.stateDir, `service-app-${randomUUID()}`);
  await secureDirectory(temp);
  await cp(join(sourceRoot, 'dist'), join(temp, 'dist'), { recursive: true, dereference: true });
  await stageDependencies(sourceRoot, join(temp, 'node_modules'));
  await cp(join(sourceRoot, 'native'), join(temp, 'native'), { recursive: true, dereference: true });
  await cp(join(sourceRoot, 'package.json'), join(temp, 'package.json'));
  const bundled = join(temp, 'node_modules', 'node', 'bin', 'node');
  const embedded = await stat(bundled).then(() => true, () => false);
  await rename(temp, app);
  const node = embedded ? join(app, 'node_modules', 'node', 'bin', 'node') : process.execPath;
  const content = renderPlist(node, join(app, 'dist', 'daemon.js'), paths.logDir, config);
  const file = await open(paths.plist, 'wx', 0o600);
  try { await file.writeFile(content); await file.sync(); } finally { await file.close(); }
  return { ...paths, app };
}
export async function launchAction(action: 'start' | 'stop' | 'uninstall', config: Config, home = homedir(), run: (file: string, args: string[]) => Promise<unknown> = exec) {
  const { plist } = installPaths(config, home);
  const domain = `gui/${process.getuid?.() ?? 0}`;
  if (action === 'start') await run('launchctl', ['bootstrap', domain, plist]);
  else {
    try { await run('launchctl', ['bootout', domain, plist]); }
    catch (error) {
      if (action === 'stop') throw error;
      try { await run('launchctl', ['print', `${domain}/${serviceLabel}`]); throw error; }
      catch (check) {
        if (check === error || !/Could not find service|service not found|No such process/i.test(String((check as { stderr?: string }).stderr ?? ''))) throw error;
      }
    }
  }
  if (action === 'uninstall') {
    const info = await lstat(plist);
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error('unsafe_service_plist');
    const content = await readFile(plist, 'utf8');
    if (!content.includes(string(serviceLabel))) throw new Error('unexpected_service_plist');
    await import('node:fs/promises').then(fs => fs.unlink(plist));
  }
}
