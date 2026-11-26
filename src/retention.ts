import { lstat, readdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { Config } from './private.js';

const inside = (root: string, path: string) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); };
async function checked(path: string, directory: boolean) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile()) || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error('unsafe_retention_path');
  return info;
}

// Preview only. Originals referenced by any retained bundle/journal are never candidates.
export async function retentionPreview(config: Pick<Config, 'stateDir'>, now = Date.now()) {
  const root = join(config.stateDir, 'context-cache');
  const eligible: Array<{ path: string; reason: string; size: number }> = [];
  const protectedPaths = new Set<string>();
  let active = false;
  const protect = (value: unknown) => {
    if (typeof value === 'string' && isAbsolute(value) && inside(root, value)) protectedPaths.add(value);
    else if (Array.isArray(value)) value.forEach(protect);
    else if (value && typeof value === 'object') Object.values(value).forEach(protect);
  };
  const json = async (path: string) => {
    const info = await checked(path, false);
    if (info.size > 8 * 1024 * 1024) throw new Error('retention_record_too_large');
    return JSON.parse(await readFile(path, 'utf8'));
  };
  try {
    await checked(config.stateDir, true);
    try { await checked(root, true); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { previewOnly: true, complete: true, eligible, protectedReferences: 0, activeOperations: false }; throw error; }
    const journal = join(config.stateDir, 'operations');
    try {
      await checked(journal, true);
      for (const name of await readdir(journal)) {
        if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
        const operation = await json(join(journal, name));
        if (!['queued', 'running', 'action_started', 'verifying', 'outcome_unknown', 'succeeded', 'failed'].includes(operation.stage)) throw new Error('invalid_retention_record');
        active ||= ['queued', 'running', 'action_started', 'verifying', 'outcome_unknown'].includes(operation.stage);
        protect(operation);
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const accounts = await readdir(root);
    for (const accountId of accounts) {
      if (!/^[a-f0-9]{64}$/.test(accountId)) throw new Error('unknown_cache_entry');
      const account = join(root, accountId); await checked(account, true);
      const bundles = join(account, 'bundles'); await checked(bundles, true);
      for (const id of await readdir(bundles)) {
        if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('unknown_bundle_entry');
        const bundle = join(bundles, id); await checked(bundle, true);
        protect(await json(join(bundle, 'manifest.json')));
      }
    }
    // A running/interrupted/unknown operation may still refer to staged paths not in its progress record.
    if (active) return { previewOnly: true, complete: true, eligible, protectedReferences: protectedPaths.size, activeOperations: true };
    for (const accountId of accounts) for (const kind of ['catalogs', 'sources', 'objects']) {
      const dir = join(root, accountId, kind); await checked(dir, true);
      for (const name of await readdir(dir)) {
        const path = join(dir, name);
        if ([...protectedPaths].some(ref => ref === path || ref.startsWith(`${path}${sep}`))) continue;
        if (kind === 'objects') {
          if (!/^(?:\.pending-[A-Za-z0-9]+|[a-f0-9]{64}-[a-f0-9]{64}-[a-z0-9]+(?:-[a-f0-9-]{36}|\.previous-[a-f0-9-]{36})?)$/.test(name)) throw new Error('unknown_cache_object');
          const info = await checked(path, true);
          if (now - info.mtimeMs >= 24 * 60 * 60 * 1000) eligible.push({ path, size: 0, reason: 'unreferenced_object_older_than_24_hours' });
        } else {
          if (!/^[a-f0-9]{64}\.json$/.test(name)) throw new Error('unknown_cache_record');
          const info = await checked(path, false); const record = await json(path);
          const observed = Date.parse(kind === 'catalogs' ? record.observedAt : record.downloadedAt);
          if (!Number.isFinite(observed)) throw new Error('invalid_retention_record');
          if (now - observed >= 15 * 60 * 1000) eligible.push({ path, size: info.size, reason: 'expired_cache_pointer' });
        }
      }
    }
    return { previewOnly: true, complete: true, eligible, protectedReferences: protectedPaths.size, activeOperations: false };
  } catch {
    return { previewOnly: true, complete: false, eligible: [], protectedReferences: protectedPaths.size, activeOperations: active, reason: 'retention_inspection_failed_no_candidates' };
  }
}
