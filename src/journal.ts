import { randomUUID, createHash } from 'node:crypto';
import { open, readdir, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Operation, Target } from './contracts.js';
import { secureDirectory } from './private.js';

export class Conflict extends Error { constructor(public code = 'state_conflict') { super(code); } }
export class JournalCorrupt extends Error { readonly code = 'journal_corrupt'; constructor(public file: string) { super('journal_corrupt'); } }
const stages = new Set(['queued', 'running', 'action_started', 'verifying', 'succeeded', 'failed', 'outcome_unknown']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mutation = (route: string) => ['upload', 'turn-in', 'teacher:create', 'teacher:grade', 'teacher:return'].includes(route);
const sameTarget = (a: Target | undefined, b: Target) => a?.courseId === b.courseId && (a.assignmentId === b.assignmentId || a.assignmentId === '__create__' || b.assignmentId === '__create__');
const canonical = (value: unknown): string => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
export class Journal {
  private operations = new Map<string, Operation>();
  private keys = new Map<string, string>();
  private gate = Promise.resolve();
  constructor(private dir: string) {}
  async open(): Promise<void> {
    await secureDirectory(this.dir);
    for (const name of await readdir(this.dir)) {
      if (!name.endsWith('.json')) continue;
      const path = join(this.dir, name);
      let operation: Operation;
      try {
        const parsed = JSON.parse(await readFile(path, 'utf8')) as Operation;
        const route = parsed.request?.route;
        const target = parsed.request?.target;
        const validTarget = target === undefined || (typeof target.courseId === 'string' && target.courseId.length > 0 && typeof target.assignmentId === 'string' && target.assignmentId.length > 0);
        if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string' || !uuid.test(parsed.id) || name !== `${parsed.id}.json`
          || typeof parsed.key !== 'string' || typeof parsed.stage !== 'string' || !stages.has(parsed.stage) || typeof route !== 'string'
          || !validTarget || (mutation(route) && target === undefined)) throw new Error('invalid_operation');
        operation = parsed;
      } catch {
        // Skipping a damaged record would forget its idempotency key and could repeat an applied mutation.
        throw new JournalCorrupt(name);
      }
      if (operation.stage === 'queued' || operation.stage === 'running') {
        await this.update(operation, 'failed', { error: { code: 'interrupted_before_action', message: 'Process stopped before external action' } });
      } else if (operation.stage === 'action_started' || operation.stage === 'verifying') {
        await this.update(operation, 'outcome_unknown', { error: { code: 'outcome_unknown', message: 'External action may have applied' } });
      }
      this.operations.set(operation.id, operation); this.keys.set(operation.key, operation.id);
    }
  }
  get(id: string) { return this.operations.get(id); }
  blocked(target: Target): boolean {
    return [...this.operations.values()].some(op => op.stage === 'outcome_unknown' && mutation(op.request.route) && sameTarget(op.request.target, target));
  }
  private busy(target: Target): boolean {
    return [...this.operations.values()].some(op => ['queued', 'running', 'action_started', 'verifying'].includes(op.stage) && mutation(op.request.route) && sameTarget(op.request.target, target));
  }
  async reserve(key: string, request: Operation['request'], permitBlocked = false): Promise<{ operation: Operation; fresh: boolean }> {
    const previous = this.gate;
    let release!: () => void;
    this.gate = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
      const oldId = this.keys.get(key);
      if (oldId) {
        const old = this.operations.get(oldId)!;
        if (canonical(old.request) !== canonical(request)) throw new Conflict();
        if (['prepare-assignment', 'teacher:prepare-review', 'context'].includes(request.route) && old.stage === 'failed' && old.error?.code === 'interrupted_before_action') {
          await this.update(old, 'queued', { error: undefined, result: undefined });
          return { operation: old, fresh: true };
        }
        return { operation: old, fresh: false };
      }
      if (!permitBlocked && request.target && this.blocked(request.target)) throw new Conflict('outcome_unknown');
      if (!permitBlocked && request.target && mutation(request.route) && this.busy(request.target)) throw new Conflict();
      const now = new Date().toISOString();
      const operation: Operation = { id: randomUUID(), key, request, stage: 'queued', createdAt: now, updatedAt: now };
      await this.save(operation);
      this.operations.set(operation.id, operation); this.keys.set(key, operation.id);
      return { operation, fresh: true };
    } finally { release(); }
  }
  async update(operation: Operation, stage: Operation['stage'], fields: Partial<Operation> = {}): Promise<void> {
    const next = { ...operation, ...fields, stage, updatedAt: new Date().toISOString(), ...(stage === 'succeeded' ? { error: undefined } : {}) };
    await this.save(next);
    Object.assign(operation, next);
  }
  private async save(operation: Operation): Promise<void> {
    const temp = join(this.dir, `${operation.id}.${randomUUID()}.tmp`);
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(operation)); await file.sync(); } finally { await file.close(); }
      await rename(temp, join(this.dir, `${operation.id}.json`));
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }
    const directory = await open(this.dir, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }
}
