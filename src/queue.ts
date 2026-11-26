import { browserReadScope } from './browser-read-scope.js';

export class QueueError extends Error { constructor(public code: 'queue_full' | 'queue_timeout') { super(code); } }
export class SerialQueue {
  private tail = Promise.resolve();
  private pending = 0;
  private accepting = true;
  constructor(private limit = 32, private waitMs = 120_000, private cancelRead?: () => Promise<void>) {}
  get size() { return this.pending; }
  stop() { this.accepting = false; }
  drain() { return this.tail; }
  runRead<T>(work: () => Promise<T>, waitMs = this.waitMs): Promise<T> { return this.run(work, true, false, waitMs); }
  runDurableRead<T>(work: () => Promise<T>): Promise<T> { return this.run(work, true, true); }
  run<T>(work: () => Promise<T>, read = false, durable = false, waitMs = this.waitMs): Promise<T> {
    if (!this.accepting) return Promise.reject(new QueueError('queue_full'));
    if (this.pending >= this.limit) return Promise.reject(new QueueError('queue_full'));
    this.pending++;
    const started = Date.now();
    let timedOut = false;
    let timer: NodeJS.Timeout;
    let readTimer: NodeJS.Timeout | undefined;
    let active = false;
    const task = this.tail.then(async () => {
      clearTimeout(timer);
      if (timedOut || Date.now() - started > waitMs) throw new QueueError('queue_timeout');
      active = true;
      try { return await (read ? browserReadScope.run(new WeakSet(), work) : work()); } finally { active = false; }
    });
    // Tail follows actual work, even when a caller stops waiting; no timeout releases the browser.
    this.tail = task.then(() => undefined, () => undefined);
    void task.finally(() => { this.pending--; clearTimeout(timer); if (readTimer) clearTimeout(readTimer); }).catch(() => {});
    const waiting = new Promise<T>((_, reject) => {
      timer = setTimeout(() => { timedOut = true; reject(new QueueError('queue_timeout')); }, waitMs);
    });
    if (!read || durable) return Promise.race([task, waiting]);
    const responseDeadline = new Promise<T>((_, reject) => {
      readTimer = setTimeout(() => {
        reject(new QueueError('queue_timeout'));
        if (active) void this.cancelRead?.().catch(() => {});
      }, waitMs);
    });
    return Promise.race([task, waiting, responseDeadline]);
  }
}
