import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, open, readFile, lstat, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { platform } from 'node:os';

export type Role = 'student' | 'teacher';
export function roleFromEnv(value?: string): Role {
  if (value === undefined) return 'student';
  if (value !== 'student' && value !== 'teacher') throw new Error('invalid CLASSROOM_ROLE');
  return value;
}

export type Config = { role?: Role; stateDir: string; uploadRoot: string; downloadDir: string; port: number; maxUploadBytes: number; queueLimit: number; queueWaitMs: number };
export function configFromEnv(env = process.env): Config {
  const stateDir = env.CLASSROOM_STATE_DIR ?? (platform() === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'ClassroomLocal') : join(homedir(), '.local', 'state', 'classroom-local'));
  const uploadRoot = env.CLASSROOM_UPLOAD_ROOT ?? join(stateDir, 'uploads');
  const downloadDir = env.CLASSROOM_DOWNLOAD_DIR ?? join(homedir(), 'Downloads', 'Classroom');
  if (![stateDir, uploadRoot, downloadDir].every(isAbsolute)) throw new Error('configured paths must be absolute');
  const port = Number(env.CLASSROOM_PORT ?? 47231);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid CLASSROOM_PORT');
  const maxUploadBytes = Number(env.CLASSROOM_MAX_UPLOAD_BYTES ?? 100 * 1024 * 1024);
  if (!Number.isSafeInteger(maxUploadBytes) || maxUploadBytes < 1) throw new Error('invalid CLASSROOM_MAX_UPLOAD_BYTES');
  return { role: roleFromEnv(env.CLASSROOM_ROLE), stateDir, uploadRoot, downloadDir, port,
    maxUploadBytes, queueLimit: 32, queueWaitMs: 120_000 };
}
export async function secureDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error(`insecure private directory: ${path}`);
}
export async function privateToken(stateDir: string): Promise<string> {
  await secureDirectory(stateDir);
  const path = join(stateDir, 'token');
  try {
    const handle = await open(path, 'wx', 0o600);
    try { await handle.writeFile(randomBytes(32).toString('hex')); await handle.sync(); } finally { await handle.close(); }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const info = await lstat(path);
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error('insecure token file');
  const token = await readFile(path, 'utf8');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('invalid token file');
  return token;
}
export async function existingToken(stateDir: string): Promise<string> {
  await secureDirectory(stateDir);
  const path = join(stateDir, 'token');
  const info = await lstat(path);
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error('insecure token file');
  const token = await readFile(path, 'utf8');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('invalid token file');
  return token;
}
export function tokenMatches(actual: string | undefined, expected: string): boolean {
  const given = actual?.startsWith('Bearer ') ? actual.slice(7) : '';
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function ownedLock(stateDir: string, name: 'daemon.lock' | 'profile.lock'): Promise<() => Promise<void>> {
  await secureDirectory(stateDir);
  const path = join(stateDir, name);
  // Existing locks fail closed; manual stale-lock recovery avoids an unlink race between contenders.
  const lock = await open(path, 'wx', 0o600);
  const nonce = randomBytes(16).toString('hex');
  try { await lock.writeFile(JSON.stringify({ pid: process.pid, nonce, startedAt: new Date().toISOString() })); await lock.sync(); }
  finally { await lock.close(); }
  return async () => {
    const info = await lstat(path);
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error('unsafe_lock');
    const raw = await readFile(path, 'utf8');
    const current = JSON.parse(raw) as { pid: number; nonce: string };
    if (current.pid === process.pid && current.nonce === nonce) await unlink(path);
  };
}
export const daemonLock = (stateDir: string) => ownedLock(stateDir, 'daemon.lock');
export const profileLock = (stateDir: string) => ownedLock(stateDir, 'profile.lock');
