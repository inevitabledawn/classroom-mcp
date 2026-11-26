import { randomUUID } from 'node:crypto';
import { lstat, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function replaceDirectory(staged, target, move = rename) {
  const backup = join(dirname(target), `.codex-plugin-backup-${randomUUID()}`);
  let previous = false;
  try { await lstat(target); previous = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous) await move(target, backup);
  try { await move(staged, target); }
  catch (error) {
    if (previous) await move(backup, target);
    throw error;
  }
  if (previous) await rm(backup, { recursive: true });
}
