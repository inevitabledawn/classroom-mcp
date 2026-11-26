import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod';

const bytes = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable();
const snapshot = z.strictObject({
  observedAt: z.string().datetime({ offset: true }), state: z.string().max(40), result: z.string().max(40),
  usedBytes: bytes, limitBytes: bytes, percent: z.number().nonnegative().nullable(),
  pressure: z.enum(['unknown', 'normal', 'warning', 'critical']), lastOomAt: z.string().datetime({ offset: true }).nullable(),
});
export type WorkerMemory = z.infer<typeof snapshot> & { stale: boolean };
export async function workerMemory(port: number, directory = '/run/classroom-memory'): Promise<WorkerMemory | null> {
  if (![47331, 47332, 47333].includes(port)) return null;
  try {
    const path = `${directory}/${port}.json`;
    if ((await stat(path)).size > 4096) return null;
    const raw = await readFile(path, 'utf8');
    if (raw.length > 4096) return null;
    const value = snapshot.parse(JSON.parse(raw));
    const age = Date.now() - Date.parse(value.observedAt);
    return { ...value, stale: age < 0 || age > 45_000 };
  } catch { return null; }
}
export function memoryNotice(memory: WorkerMemory) {
  return { type: 'worker_memory', ...memory,
    advice: memory.stale ? 'Snapshot is stale; current memory pressure is unknown.'
      : memory.pressure === 'warning' || memory.pressure === 'critical'
        ? 'Memory is near the worker limit. Avoid starting heavy context jobs; report this warning to the user. Do not retry writes blindly.'
        : 'Memory snapshot only; lastOomAt is historical and does not establish the cause of a current error.' };
}
