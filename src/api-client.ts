import { configFromEnv, existingToken, type Config } from './private.js';
import { externalMutation, runtimeIdentity } from './runtime.js';

export class ClientFailure extends Error { constructor(public code: string) { super(code); } }
export class LocalClient {
  private verifiedIdentity = false;
  constructor(private config: Config = configFromEnv()) {}
  async request(method: 'GET' | 'POST', path: string, body?: unknown, idempotencyKey?: string): Promise<unknown> {
    if (externalMutation(method, path) && !this.verifiedIdentity) await this.request('GET', '/health');
    let token: string;
    try { token = await existingToken(this.config.stateDir); } catch { throw new ClientFailure('token_unavailable'); }
    const runtime = await runtimeIdentity();
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, 'x-classroom-role': this.config.role ?? 'student', 'x-classroom-build': runtime.buildId };
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      if (!idempotencyKey) throw new ClientFailure('idempotency_key_required');
      headers['Idempotency-Key'] = idempotencyKey;
    }
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${this.config.port}${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined, signal: AbortSignal.timeout(125_000) });
    } catch (error) {
      // A request that timed out may still be running in the daemon; do not report it as a dead daemon.
      throw new ClientFailure(error instanceof DOMException && error.name === 'TimeoutError' ? 'daemon_timeout' : 'daemon_unavailable');
    }
    if (response.status !== 401) {
      if (!response.headers.get('x-classroom-build')) throw new ClientFailure('daemon_upgrade_required');
      if (response.headers.get('x-classroom-role') !== (this.config.role ?? 'student')) throw new ClientFailure('adapter_daemon_role_mismatch');
      if (response.headers.get('x-classroom-build') !== runtime.buildId) throw new ClientFailure('adapter_daemon_build_mismatch');
      this.verifiedIdentity = true;
    }
    let value: unknown;
    try { value = await response.json(); } catch { throw new ClientFailure('invalid_daemon_response'); }
    if (!response.ok) {
      const code = (value as { error?: { code?: unknown } })?.error?.code;
      throw new ClientFailure(typeof code === 'string' && /^[a-z_]+$/.test(code) ? code : 'daemon_error');
    }
    return value;
  }
}
export const coursePath = (courseId: string) => `/courses/${encodeURIComponent(courseId)}`;
export const assignmentPath = (courseId: string, assignmentId: string) => `${coursePath(courseId)}/assignments/${encodeURIComponent(assignmentId)}`;
