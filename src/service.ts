import { teacherId, teacherCourseParams, teacherTarget, studentTarget, teacherAssignmentSchema, teacherSubmissionSchema, createAssignmentBody, gradeBody, expectedWork, sameAttachmentIds, workMatches } from './teacher.js';
import Fastify from 'fastify';
import { join } from 'node:path';
import { unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { assignmentReferenceSchema, assignmentSchema, courseSchema, detailTypeSchema, downloadBody, emptyBody, indexQuery, listSchema, refreshQuery, sessionSchema, teacherViewSchema, turnInBody, uploadBody, type Assignment, type ClassroomAdapter, type Operation, type Target } from './contracts.js';
import { configFromEnv, roleFromEnv, daemonLock, privateToken, tokenMatches, type Config } from './private.js';
import { Journal, Conflict } from './journal.js';
import { SerialQueue, QueueError } from './queue.js';
import { defaultFormat, FileFailure, publishDownload, snapshotUpload } from './files.js';
import { buildContext, contextInput } from './context.js';
import { prepareAssignment, preparationInput, preparationWait } from './preparation.js';
import { upcomingSchema, type Upcoming } from './upcoming.js';
import { externalMutation, runtimeIdentity } from './runtime.js';
import { resolutionInput, resolveAssignment } from './resolution.js';
import { reviewInput, prepareReview } from './review.js';
import { preparationLimits } from './preparation-limits.js';

export class ApiFailure extends Error { constructor(public code: string, public status = 409) { super(code); } }
class VerifiedFailure extends ApiFailure {}
const idSchema = z.strictObject({ courseId: z.string().min(1), assignmentId: z.string().min(1) });
const attachmentParams = idSchema.extend({ attachmentId: z.string().min(1) });
const operationParams = z.strictObject({ operationId: z.uuid() });
const verifiedSession = async (adapter: ClassroomAdapter) => {
  const session = sessionSchema.parse(await adapter.session());
  if (session.reason === 'account_mismatch' || session.reason === 'account_unbound') throw new ApiFailure('account_mismatch');
  if (session.state === 'unknown') throw new ApiFailure('session_unverified', 503);
  if (session.state !== 'authenticated') throw new ApiFailure(session.state === 'challenge_required' ? 'challenge_required' : 'login_required', 401);
  if (!session.accountBound || !session.accountId || !session.lastAccessProof) throw new ApiFailure('account_mismatch');
  return session;
};
const checkedAssignment = async (adapter: ClassroomAdapter, target: Target, materialsOnly = false, expectedAttachmentId?: string): Promise<Assignment> => {
  await verifiedSession(adapter);
  const assignment = assignmentSchema.parse(await adapter.assignment(target, materialsOnly, expectedAttachmentId));
  if (assignment.id !== target.assignmentId || assignment.courseId !== target.courseId) throw new ApiFailure('state_conflict');
  return assignment;
};
const sameIds = (actual: string[], expected: string[]) => actual.length === expected.length && new Set(actual).size === actual.length && actual.every(id => expected.includes(id));

export async function createService(adapter: ClassroomAdapter, config: Config, token: string) {
  const role = roleFromEnv(config.role ?? 'student');
  const runtime = await runtimeIdentity();
  const journal = new Journal(join(config.stateDir, 'operations'));
  await journal.open();
  const queue = new SerialQueue(config.queueLimit, config.queueWaitMs, () => adapter.cancelRead?.() ?? Promise.resolve());
  const upcomingCache = new Map<string, { at: number; value: Upcoming }>();
  let loginPending = false;
  const requireReady = () => { if (loginPending) throw new ApiFailure('login_required', 409); };
  const snapshots = new Map<string, { at: number; value: unknown }>();
  const readSnapshot = async <T>(key: string, schema: z.ZodType<T>, load: () => Promise<unknown>, refresh: string) => {
    requireReady(); const session = await verifiedSession(adapter);
    const cacheKey = JSON.stringify([session.accountId, key]);
    const cached = snapshots.get(cacheKey);
    if (refresh === 'false' && cached && Date.now() - cached.at >= 0 && Date.now() - cached.at < 60_000) return schema.parse(cached.value);
    const value = schema.parse(await load());
    for (const [key, entry] of snapshots) if (Date.now() - entry.at >= 60_000) snapshots.delete(key);
    if (snapshots.size >= 128) snapshots.delete(snapshots.keys().next().value!);
    snapshots.set(cacheKey, { at: Date.now(), value });
    return value;
  };
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024, trustProxy: false });
  app.addHook('onRequest', async (request, reply) => {
    reply.headers({ 'x-classroom-role': role, 'x-classroom-version': runtime.version, 'x-classroom-build': runtime.buildId });
    if (request.routeOptions.url === '/session/login/finish') {
      const host = request.headers.host ?? '';
      if (![`127.0.0.1:${config.port}`, `localhost:${config.port}`].includes(host)) throw new ApiFailure('host_rejected', 403);
      const origin = request.headers.origin;
      if (origin !== undefined && origin !== `http://${host}`) throw new ApiFailure('origin_rejected', 403);
      return;
    }
    if (!tokenMatches(request.headers.authorization, token)) throw new ApiFailure('unauthorized', 401);
    if (request.headers.origin !== undefined) throw new ApiFailure('origin_rejected', 403);
    if (![`127.0.0.1:${config.port}`, `localhost:${config.port}`].includes(request.headers.host ?? '')) throw new ApiFailure('host_rejected', 403);
    if (request.method === 'POST' && !/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) throw new ApiFailure('content_type_rejected', 415);
    if (request.headers['x-classroom-role'] !== undefined && request.headers['x-classroom-role'] !== role) throw new ApiFailure('adapter_daemon_role_mismatch');
    if (request.headers['x-classroom-build'] !== undefined && request.headers['x-classroom-build'] !== runtime.buildId) throw new ApiFailure('adapter_daemon_build_mismatch');
  });
  app.addHook('preHandler', async request => {
    const route = request.routeOptions.url ?? '';
    const common = route === '/health' || route.startsWith('/session') || route.startsWith('/operations/');
    if (!common && (route.startsWith('/teacher/') ? 'teacher' : 'student') !== role) throw new ApiFailure('role_forbidden', 403);
    if (externalMutation(request.method, route) && (!request.headers['x-classroom-role'] || !request.headers['x-classroom-build'])) throw new ApiFailure('adapter_upgrade_required');
  });
  app.setErrorHandler((error, _, reply) => {
    const code = (error as { statusCode?: number }).statusCode === 413 ? 'body_too_large' : error instanceof ApiFailure || error instanceof FileFailure || error instanceof QueueError || error instanceof Conflict ? error.code : error instanceof z.ZodError || (error as { statusCode?: number }).statusCode === 400 ? 'invalid_request' : 'internal_error';
    const status = code === 'body_too_large' ? 413 : error instanceof ApiFailure ? error.status : code === 'invalid_request' ? 400 : code === 'queue_full' ? 503 : code === 'internal_error' ? 500 : 409;
    reply.code(status).send({ error: { code, message: code } });
  });
  const accountScope = (accountId: string) => createHash('sha256').update(`${role}:${accountId}`).digest('hex');
  const requireOperationRole = (operation: Operation) => {
    let current = operation;
    const seen = new Set<string>();
    while (current.request.route.startsWith('reconcile:')) {
      if (seen.has(current.id)) throw new ApiFailure('role_forbidden', 403);
      seen.add(current.id);
      const original = journal.get(current.request.route.slice('reconcile:'.length));
      if (!original) throw new ApiFailure('role_forbidden', 403);
      current = original;
    }
    if (current.request.route.startsWith('/session/')) return;
    if ((current.request.route.startsWith('teacher:') ? 'teacher' : 'student') !== role) throw new ApiFailure('role_forbidden', 403);
  };
  const enqueue = async (key: string | undefined, request: Operation['request'], task: (operation: Operation) => Promise<unknown>, permitBlocked = false, prepare?: (operation: Operation) => Promise<void>) => {
    if (!key || key.length > 200 || /[^\x21-\x7e]/.test(key)) throw new ApiFailure('invalid_idempotency_key', 400);
    const { operation, fresh } = await journal.reserve(key, request, permitBlocked);
    if (fresh) {
      if (prepare) {
        try { await prepare(operation); }
        catch (error) {
          const code = error instanceof FileFailure ? error.code : 'invalid_file';
          await journal.update(operation, 'failed', { error: { code, message: code } });
          throw error;
        }
      }
      const durableRead = ['prepare-assignment', 'teacher:prepare-review', 'context'].includes(request.route);
      const schedule = (work: () => Promise<void>) => durableRead ? queue.runDurableRead(work) : queue.run(work);
      void schedule(async () => {
        let budgetExpired = false;
        const budgetTimer = durableRead ? setTimeout(() => {
          budgetExpired = true;
          void adapter.cancelRead?.().catch(() => {});
        }, preparationLimits.durationMs) : undefined;
        try {
          if (request.route !== '/session/login' && request.route !== '/session/login/complete') requireReady();
          if (request.target && !permitBlocked && journal.blocked(request.target)) throw new ApiFailure('outcome_unknown');
          await journal.update(operation, 'running');
          const result = await task(operation);
          if (budgetExpired) throw new FileFailure('preparation_budget_exhausted');
          await journal.update(operation, 'succeeded', { result });
          if (operation.snapshot) await unlink(operation.snapshot.path).catch(() => {});
        } catch (error) {
          const code = error instanceof ApiFailure || error instanceof FileFailure || error instanceof QueueError || error instanceof Conflict ? error.code : 'internal_error';
          const stage = error instanceof VerifiedFailure ? 'failed' : ['action_started', 'verifying'].includes(operation.stage) ? 'outcome_unknown' : 'failed';
          try { await journal.update(operation, stage, { error: { code: stage === 'outcome_unknown' ? 'outcome_unknown' : code, message: code } }); }
          catch { operation.stage = 'outcome_unknown'; operation.error = { code: 'outcome_unknown', message: 'journal_unavailable' }; }
          if (stage === 'failed' && operation.snapshot) await unlink(operation.snapshot.path).catch(() => {});
        } finally { if (budgetTimer) clearTimeout(budgetTimer); }
      }).catch(async error => {
        const stage = ['action_started', 'verifying', 'outcome_unknown'].includes(operation.stage) ? 'outcome_unknown' : 'failed';
        try { await journal.update(operation, stage, { error: { code: stage === 'outcome_unknown' ? 'outcome_unknown' : error instanceof QueueError ? error.code : 'internal_error', message: 'Queue rejected operation' } }); }
        catch { operation.stage = 'outcome_unknown'; operation.error = { code: 'outcome_unknown', message: 'journal_unavailable' }; }
      });
    }
    return { operationId: operation.id };
  };
  app.addHook('onClose', async () => { queue.stop(); await queue.drain(); await adapter.close?.(); });
  app.get('/health', async () => ({ status: 'ok', role, ...runtime, browser: adapter.browserStatus?.() ?? 'unknown', queue: { pending: queue.size } }));
  const operationView = (op: Operation) => ({ id: op.id, request: { route: op.request.route, target: op.request.target }, stage: op.stage, createdAt: op.createdAt, updatedAt: op.updatedAt, result: op.result, error: op.error,
    snapshot: op.snapshot ? { sha256: op.snapshot.sha256, size: op.snapshot.size, name: op.snapshot.name } : undefined,
    uploadPhase: op.uploadPhase });
  const pendingResultView = (op: Operation) => ({ id: op.id, request: { route: op.request.route, target: op.request.target }, stage: 'running', workStage: op.stage,
    resultPending: true, createdAt: op.createdAt, updatedAt: op.updatedAt, result: { phase: 'verifying_result_access' } });
  const waitForOperation = async (op: Operation, waitSeconds: number) => {
    const until = Date.now() + waitSeconds * 1000;
    while (!['succeeded', 'failed', 'outcome_unknown'].includes(op.stage) && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, Math.min(50, until - Date.now())));
    }
    return operationView(op);
  };
  const verifyPreparationResult = async (op: Operation, responseDeadline: number) => {
    // Pending progress contains counts only; never queue a session read behind a running preparation just to poll it.
    if (['prepare-assignment', 'teacher:prepare-review', 'context'].includes(op.request.route) && ['succeeded', 'failed'].includes(op.stage)) {
      if (!op.accountScope) { if (op.stage === 'succeeded') throw new ApiFailure('operation_account_unverified'); return true; }
      const remaining = responseDeadline - Date.now();
      if (queue.size || remaining <= 0) return false;
      let session;
      try { session = await queue.runRead(() => verifiedSession(adapter), remaining); }
      catch (error) { if (error instanceof QueueError && error.code === 'queue_timeout') return false; throw error; }
      if (op.accountScope !== accountScope(session.accountId!)) throw new ApiFailure('account_mismatch');
    }
    return true;
  };
  app.get('/operations/:operationId', async (request, reply) => {
    const { operationId } = operationParams.parse(request.params);
    const op = journal.get(operationId);
    if (!op) throw new ApiFailure('not_found', 404);
    requireOperationRole(op);
    const { waitSeconds } = z.strictObject({ waitSeconds: z.coerce.number().int().min(0).max(25).default(25) }).parse(request.query);
    const responseDeadline = Date.now() + waitSeconds * 1000;
    await waitForOperation(op, waitSeconds);
    if (!await verifyPreparationResult(op, responseDeadline)) { reply.code(202); return pendingResultView(op); }
    return operationView(op);
  });
  app.get('/session', async () => queue.runRead(() => adapter.session().then(value => sessionSchema.parse(value))));
  app.get('/resolve-assignment', async request => {
    const input = resolutionInput.parse(request.query); requireReady();
    return queue.runRead(async () => { await verifiedSession(adapter); return resolveAssignment(adapter, input); });
  });
  app.post('/context', async (request, reply) => {
    const body = contextInput.parse(request.body);
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: 'context', body }, async op => {
      const session = await verifiedSession(adapter);
      if (op.accountScope && op.accountScope !== accountScope(session.accountId!)) throw new ApiFailure('account_mismatch');
      await journal.update(op, 'running', { accountScope: accountScope(session.accountId!) });
      return buildContext(adapter, config, session.accountId!, body, op.id, async result => { await journal.update(op, 'running', { result }); });
    });
  });
  app.post('/prepare-assignment', async (request, reply) => {
    const { waitSeconds, ...body } = preparationInput.extend({ waitSeconds: preparationWait }).parse(request.body);
    const responseDeadline = Date.now() + waitSeconds * 1000;
    requireReady();
    const handle = await enqueue(request.headers['idempotency-key'] as string | undefined,
      { route: 'prepare-assignment', target: { courseId: body.courseId, assignmentId: body.assignmentId }, body }, async op => {
        const current = await verifiedSession(adapter);
        if (op.accountScope && op.accountScope !== accountScope(current.accountId!)) throw new ApiFailure('account_mismatch');
        await journal.update(op, 'running', { accountScope: accountScope(current.accountId!) });
        return prepareAssignment(adapter, config, current.accountId!, body, op.id, async result => { await journal.update(op, 'running', { result }); });
      });
    // Waiting happens outside browser ownership; the task never enqueues work behind itself.
    const op = journal.get(handle.operationId)!;
    await waitForOperation(op, Math.max(0, (responseDeadline - Date.now()) / 1000));
    if (!await verifyPreparationResult(op, responseDeadline)) { reply.code(202); return { operationId: op.id, ...pendingResultView(op) }; }
    const operation = operationView(op);
    reply.code(['succeeded', 'failed', 'outcome_unknown'].includes(operation.stage) ? 200 : 202);
    return { operationId: handle.operationId, ...operation };
  });
  app.post('/teacher/prepare-review', async (request, reply) => {
    const { waitSeconds, ...body } = reviewInput.safeExtend({ waitSeconds: preparationWait }).parse(request.body);
    const responseDeadline = Date.now() + waitSeconds * 1000;
    requireReady();
    const handle = await enqueue(request.headers['idempotency-key'] as string | undefined,
      { route: 'teacher:prepare-review', target: { courseId: body.courseId, assignmentId: body.assignmentId }, body }, async op => {
        const current = await verifiedSession(adapter);
        if (op.accountScope && op.accountScope !== accountScope(current.accountId!)) throw new ApiFailure('account_mismatch');
        await journal.update(op, 'running', { accountScope: accountScope(current.accountId!) });
        return prepareReview(adapter, config, current.accountId!, body, op.id, async result => { await journal.update(op, 'running', { result }); });
      });
    const op = journal.get(handle.operationId)!;
    await waitForOperation(op, Math.max(0, (responseDeadline - Date.now()) / 1000));
    if (!await verifyPreparationResult(op, responseDeadline)) { reply.code(202); return { operationId: op.id, ...pendingResultView(op) }; }
    reply.code(['succeeded', 'failed', 'outcome_unknown'].includes(op.stage) ? 200 : 202);
    return { operationId: op.id, ...operationView(op) };
  });
  app.post('/session/login', async (request, reply) => {
    const body = emptyBody.parse(request.body ?? {});
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: '/session/login', body }, async () => {
      loginPending = true;
      try {
        const session = sessionSchema.parse(await adapter.login());
        loginPending = !(session.state === 'authenticated' && session.accountBound && session.accountId && session.lastAccessProof);
        return session;
      }
      catch (error) { loginPending = false; throw error; }
    });
  });
  app.post('/session/login/complete', async (request, reply) => {
    const body = emptyBody.parse(request.body ?? {});
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: '/session/login/complete', body }, async () => {
      try {
        const session = sessionSchema.parse(await adapter.completeLogin());
        loginPending = false;
        return session;
      } catch (error) {
        // A failed completion must not leave every content route gated as if login were still pending.
        loginPending = false;
        throw error;
      }
    });
  });
  app.get('/session/login/wait', async request => {
    const { waitSeconds } = z.strictObject({ waitSeconds: z.coerce.number().int().min(0).max(25).default(25) }).parse(request.query);
    const until = Date.now() + waitSeconds * 1000;
    const loginState = () => adapter.loginState?.() ?? { nativeAlive: false, finished: false };
    // Liveness only: never queue a session/browser probe while the human owns the native window.
    while (loginState().nativeAlive === true && loginState().finished !== true && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 250));
    const current = loginState();
    return { pending: loginPending, nativeAlive: current.nativeAlive === true, finished: current.finished === true };
  });
  app.get('/session/login/finish', async (request, reply) => {
    if (role !== 'teacher') throw new ApiFailure('not_found', 404);
    reply.type('text/html; charset=utf-8');
    reply.header('cache-control', 'no-store');
    reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'");
    return `<!doctype html><meta charset="utf-8"><title>Finish teacher sign-in</title>
<style>body{font:16px system-ui;max-width:38rem;margin:4rem auto;padding:0 1.5rem;color:#202124}h1{font-size:1.5rem}button{font:inherit;padding:.7rem 1.2rem;background:#1a73e8;color:#fff;border:0;border-radius:.35rem;cursor:pointer}button:disabled{background:#9aa0a6}#status{margin-top:1rem;color:#3c4043}</style>
<main><h1>Finish teacher sign-in</h1><p>Complete Google sign-in in the Classroom and Drive tabs, then click <strong>Finish sign-in</strong>. This signals the waiting login command. If the command is still waiting, it will close the dedicated Chrome window; if you stopped it, rerun login in Terminal to finish.</p><button id="finish">Finish sign-in</button><p id="status" role="status"></p></main>
<script>
(() => {
  const token = location.hash.startsWith('#') ? location.hash.slice(1) : '';
  const button = document.getElementById('finish');
  const status = document.getElementById('status');
  button.addEventListener('click', async () => {
    if (!/^[a-f0-9]{64}$/.test(token)) { status.textContent = 'Invalid finish link.'; return; }
    button.disabled = true;
    try {
      const response = await fetch('/session/login/finish', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
      status.textContent = response.ok ? 'Finishing. The dedicated Chrome window will close.' : 'This finish link is no longer valid.';
    } catch {
      status.textContent = 'Could not reach the local teacher service.';
      button.disabled = false;
    }
  });
})();
</script>`;
  });
  app.post('/session/login/finish', async request => {
    if (role !== 'teacher') throw new ApiFailure('not_found', 404);
    const { token } = z.strictObject({ token: z.string().regex(/^[a-f0-9]{64}$/) }).parse(request.body);
    if (!adapter.finishLogin?.(token)) throw new ApiFailure('invalid_login_finish', 403);
    return { ok: true };
  });
  app.post('/session/login/signal-finish', async () => {
    if (role !== 'teacher') throw new ApiFailure('not_found', 404);
    if (!adapter.signalLoginFinish?.()) throw new ApiFailure('native_login_not_active', 409);
    return { ok: true };
  });
  app.get('/upcoming', async request => {
    const { week, refresh } = z.strictObject({ week: z.enum(['current', 'next']).default('next'), refresh: z.enum(['true', 'false']).default('false') }).parse(request.query);
    requireReady();
    return queue.runRead(async () => {
      requireReady(); const session = await verifiedSession(adapter);
      const key = `${session.accountId}:${week}`;
      const cached = upcomingCache.get(key);
      if (refresh === 'false' && cached && Date.now() - cached.at < 60_000) return { ...cached.value, cached: true };
      if (!adapter.upcoming) throw new ApiFailure('unsupported_operation', 501);
      const value = upcomingSchema.parse(await adapter.upcoming(week));
      if (value.week !== week) throw new ApiFailure('state_conflict');
      upcomingCache.clear(); upcomingCache.set(key, { at: Date.now(), value });
      return { ...value, cached: false };
    });
  });
  app.get('/courses', async request => {
    const { refresh } = refreshQuery.parse(request.query); requireReady();
    return queue.runRead(() => readSnapshot('courses', listSchema(courseSchema), () => adapter.courses(), refresh));
  });
  app.get('/courses/:courseId/assignments', async request => { requireReady(); return queue.runRead(async () => {
    const { courseId } = z.strictObject({ courseId: z.string().min(1) }).parse(request.params);
    requireReady(); await verifiedSession(adapter);
    return listSchema(assignmentSchema).parse(await adapter.assignments(courseId));
  }); });
  app.get('/courses/:courseId/assignment-index', async request => {
    const { courseId } = z.strictObject({ courseId: z.string().min(1) }).parse(request.params);
    const { offset, limit, refresh } = indexQuery.extend(refreshQuery.shape).parse(request.query);
    requireReady();
    return queue.runRead(() => readSnapshot(JSON.stringify(['index', courseId, offset, limit]), listSchema(assignmentReferenceSchema), async () => {
      if (!adapter.assignmentIndex) throw new ApiFailure('unsupported_operation', 501);
      const result = listSchema(assignmentReferenceSchema).parse(await adapter.assignmentIndex(courseId, offset, limit));
      if (result.items.some(item => item.courseId !== courseId)) throw new ApiFailure('state_conflict');
      return result;
    }, refresh));
  });
  app.get('/courses/:courseId/assignments/:assignmentId', async request => {
    const { detailType, view, refresh } = refreshQuery.extend({ detailType: detailTypeSchema.optional(), view: z.literal('materials').optional() }).parse(request.query);
    const target = { ...idSchema.parse(request.params), ...(detailType ? { detailType } : {}) };
    requireReady(); return queue.runRead(async () => {
      requireReady();
      if (view !== 'materials') return checkedAssignment(adapter, target);
      return readSnapshot(JSON.stringify(['teacher', target]), teacherViewSchema, async () => {
        const value = assignmentSchema.parse(await adapter.assignment(target, true));
        if (value.id !== target.assignmentId || value.courseId !== target.courseId) throw new ApiFailure('state_conflict');
        return { id: value.id, courseId: value.courseId, title: value.title, text: value.text, observedAt: value.observedAt, sourceUrl: value.sourceUrl, teacherAttachments: value.teacherAttachments };
      }, refresh);
    });
  });
  const base = '/courses/:courseId/assignments/:assignmentId';
  app.post(`${base}/attachments/:attachmentId/download`, async (request, reply) => {
    const params = attachmentParams.parse(request.params); const body = downloadBody.parse(request.body ?? {});
    const target = { courseId: params.courseId, assignmentId: params.assignmentId, ...(body.detailType ? { detailType: body.detailType } : {}) };
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: `download:${params.attachmentId}`, target, body }, async op => {
      const assignment = await checkedAssignment(adapter, target, true, params.attachmentId);
      const attachment = assignment.teacherAttachments.find(a => a.id === params.attachmentId);
      if (!attachment || !assignment.capabilities.download.supported) throw new ApiFailure('unsupported_operation');
      const format = body.format ?? defaultFormat(attachment);
      if (!attachment.availableDownloadFormats.includes(format)) throw new ApiFailure('unsupported_operation');
      const data = await adapter.download(target, attachment.id, format);
      await journal.update(op, 'action_started');
      return publishDownload(data, attachment, format, config.downloadDir);
    });
  });
  app.post(`${base}/submission/attachments`, async (request, reply) => {
    const target = idSchema.parse(request.params); const body = uploadBody.parse(request.body);
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: 'upload', target, body }, async op => {
      const snapshot = op.snapshot!;
      const before = await checkedAssignment(adapter, target);
      if (before.type !== 'assignment' || !before.capabilities.upload.supported || before.submission.state !== 'not_submitted') throw new ApiFailure('unsupported_operation');
      const beforeAttachmentIds = before.submission.attachments.map(item => item.id);
      if (new Set(beforeAttachmentIds).size !== beforeAttachmentIds.length) throw new ApiFailure('state_conflict');
      await journal.update(op, 'action_started', { beforeAttachmentIds });
      await adapter.upload(target, snapshot.path, snapshot.name, beforeAttachmentIds, async (uploadPhase, driveFileId) => {
        await journal.update(op, 'action_started', { uploadPhase, ...(driveFileId ? { driveFileId } : {}) });
      });
      await journal.update(op, 'verifying');
      const result = await adapter.reconcile(op);
      if (result.verdict === 'failed') throw new VerifiedFailure('state_conflict');
      if (result.verdict === 'unknown') throw new ApiFailure('outcome_unknown');
      return result;
    }, false, async op => {
      const snapshot = await snapshotUpload(config.uploadRoot, body.relativePath, join(config.stateDir, 'snapshots'), config.maxUploadBytes);
      await journal.update(op, 'queued', { snapshot });
    });
  });
  app.post(`${base}/submission/turn-in`, async (request, reply) => {
    const target = idSchema.parse(request.params); const body = turnInBody.parse(request.body);
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: 'turn-in', target, body }, async op => {
      const assignment = await checkedAssignment(adapter, target);
      if (assignment.submission.state === 'submitted') return { code: 'already_submitted' };
      if (assignment.type !== 'assignment' || !assignment.capabilities.turnIn.supported) throw new ApiFailure('unsupported_operation');
      if (assignment.submission.state !== body.expectedState || !['not_submitted', 'returned'].includes(assignment.submission.state)) throw new ApiFailure('state_conflict');
      const ids = assignment.submission.attachments.map(item => item.id);
      if (!sameIds(ids, body.expectedAttachmentIds) || (!body.allowEmpty && ids.length === 0)) throw new ApiFailure('state_conflict');
      await adapter.turnIn(target, body.expectedAttachmentIds, () => journal.update(op, 'action_started'));
      await journal.update(op, 'verifying');
      const result = await adapter.reconcile(op);
      if (result.verdict === 'failed') throw new VerifiedFailure('state_conflict');
      if (result.verdict === 'unknown') throw new ApiFailure('outcome_unknown');
      return result;
    });
  });
  const teacherWork = async (target: Target, studentId: string) => {
    await verifiedSession(adapter);
    if (!adapter.teacherSubmission) throw new ApiFailure('unsupported_operation', 501);
    const work = teacherSubmissionSchema.parse(await adapter.teacherSubmission(target, studentId));
    if (work.courseId !== target.courseId || work.assignmentId !== target.assignmentId || work.studentId !== studentId) throw new ApiFailure('state_conflict');
    return work;
  };
  const teacherReconcile = async (op: Operation) => {
    await verifiedSession(adapter);
    const target = op.request.target!;
    if (op.request.route === 'teacher:create') {
      const body = createAssignmentBody.parse(op.request.body);
      const result = op.result as { id?: string } | undefined;
      // Without a recorded ID, a matching title cannot prove which operation created it.
      if (!result?.id || !adapter.teacherAssignment) return { verdict: 'unknown' as const, evidence: 'created_id_unavailable' };
      const current = teacherAssignmentSchema.parse(await adapter.teacherAssignment({ courseId: target.courseId, assignmentId: result.id }));
      return { verdict: current.courseId === target.courseId && current.id === result.id && current.title === body.title && current.text === body.text && current.maxPoints === body.maxPoints ? 'succeeded' as const : 'unknown' as const, evidence: 'assignment_readback' };
    }
    const body = z.object({ studentId: teacherId, ...expectedWork.shape, grade: z.number().optional() }).parse(op.request.body);
    const work = await teacherWork(target, body.studentId);
    const matches = work.detailLoaded && sameAttachmentIds(work.attachments.map(a => a.id), body.expectedAttachmentIds) &&
      (op.request.route === 'teacher:grade' ? work.grade === body.grade && work.state === body.expectedState : work.state === 'returned' && work.grade === body.expectedGrade);
    return { verdict: matches ? 'succeeded' as const : 'unknown' as const, evidence: matches ? 'fresh_teacher_work_readback' : 'teacher_work_changed_or_unverified' };
  };
  const teacherBase = '/teacher/courses/:courseId/assignments/:assignmentId';
  app.get('/teacher/courses', async request => {
    const { refresh } = refreshQuery.parse(request.query); requireReady();
    return queue.runRead(() => readSnapshot('teacher:courses', listSchema(courseSchema), () => {
      if (!adapter.teacherCourses) throw new ApiFailure('unsupported_operation', 501);
      return adapter.teacherCourses();
    }, refresh));
  });
  app.get('/teacher/courses/:courseId/assignments', async request => {
    const { courseId } = teacherCourseParams.parse(request.params);
    const { offset, limit, refresh } = indexQuery.extend(refreshQuery.shape).parse(request.query); requireReady();
    return queue.runRead(() => readSnapshot(JSON.stringify(['teacher:index', courseId, offset, limit]), listSchema(teacherAssignmentSchema), async () => {
      if (!adapter.teacherAssignments) throw new ApiFailure('unsupported_operation', 501);
      const value = await adapter.teacherAssignments(courseId, offset, limit);
      if (value.items.some(item => item.courseId !== courseId)) throw new ApiFailure('state_conflict');
      return value;
    }, refresh));
  });
  app.get(teacherBase, async request => {
    const target = teacherTarget.parse(request.params); requireReady();
    return queue.runRead(async () => {
      requireReady(); await verifiedSession(adapter);
      if (!adapter.teacherAssignment) throw new ApiFailure('unsupported_operation', 501);
      const value = teacherAssignmentSchema.parse(await adapter.teacherAssignment(target));
      if (value.courseId !== target.courseId || value.id !== target.assignmentId) throw new ApiFailure('state_conflict');
      return value;
    });
  });
  app.get(`${teacherBase}/submissions`, async request => {
    const target = teacherTarget.parse(request.params); const { offset, limit } = indexQuery.parse(request.query); requireReady();
    return queue.runRead(async () => {
      requireReady(); await verifiedSession(adapter);
      if (!adapter.teacherSubmissions) throw new ApiFailure('unsupported_operation', 501);
      const value = listSchema(teacherSubmissionSchema).parse(await adapter.teacherSubmissions(target, offset, limit));
      if (value.items.some(item => item.courseId !== target.courseId || item.assignmentId !== target.assignmentId)) throw new ApiFailure('state_conflict');
      return value;
    });
  });
  app.get(`${teacherBase}/submissions/:studentId`, async request => {
    const { studentId, ...target } = studentTarget.parse(request.params); requireReady();
    return queue.runRead(() => { requireReady(); return teacherWork(target, studentId); });
  });
  app.post('/teacher/courses/:courseId/assignments', async (request, reply) => {
    const { courseId } = teacherCourseParams.parse(request.params); const body = createAssignmentBody.parse(request.body);
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: 'teacher:create', target: { courseId, assignmentId: '__create__' }, body }, async op => {
      await verifiedSession(adapter);
      if (!adapter.teacherCreateAssignment) throw new ApiFailure('unsupported_operation', 501);
      const result = teacherAssignmentSchema.parse(await adapter.teacherCreateAssignment(courseId, body, () => journal.update(op, 'action_started')));
      if (result.courseId !== courseId) throw new ApiFailure('state_conflict');
      await journal.update(op, 'verifying', { result });
      const proof = await teacherReconcile(op);
      if (proof.verdict !== 'succeeded') throw new ApiFailure('outcome_unknown');
      snapshots.clear(); return result;
    });
  });
  for (const action of ['grade', 'return'] as const) app.post(`${teacherBase}/submissions/:studentId/${action}`, async (request, reply) => {
    const { studentId, ...target } = studentTarget.parse(request.params);
    const body = action === 'grade' ? gradeBody.parse(request.body) : expectedWork.parse(request.body);
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: `teacher:${action}`, target, body: { ...body, studentId } }, async op => {
      const before = await teacherWork(target, studentId);
      if (!workMatches(before, body)) throw new ApiFailure('state_conflict');
      const record = () => journal.update(op, 'action_started');
      if (action === 'grade') {
        const grading = gradeBody.parse(body);
        if (before.maxPoints === null || grading.grade > before.maxPoints) throw new ApiFailure('invalid_grade', 400);
        if (!adapter.teacherSetGrade) throw new ApiFailure('unsupported_operation', 501);
        await adapter.teacherSetGrade(target, studentId, grading, record);
      } else {
        if (before.state !== 'submitted' || before.grade === null) throw new ApiFailure('state_conflict');
        if (!adapter.teacherReturn) throw new ApiFailure('unsupported_operation', 501);
        await adapter.teacherReturn(target, studentId, body, record);
      }
      await journal.update(op, 'verifying');
      const result = await teacherReconcile(op);
      if (result.verdict !== 'succeeded') throw new ApiFailure('outcome_unknown');
      snapshots.clear(); return result;
    });
  });
  app.post(`${teacherBase}/submissions/:studentId/attachments/:attachmentId/download`, async (request, reply) => {
    const { studentId, attachmentId, ...target } = studentTarget.extend({ attachmentId: teacherId }).parse(request.params);
    const body = downloadBody.omit({ detailType: true }).parse(request.body ?? {}); reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: 'teacher:download', target, body: { ...body, studentId, attachmentId } }, async () => {
      const work = await teacherWork(target, studentId);
      const attachment = work.attachments.find(a => a.id === attachmentId);
      if (!attachment || !adapter.teacherDownload) throw new ApiFailure('unsupported_operation', 501);
      const format = body.format ?? defaultFormat(attachment);
      if (!attachment.availableDownloadFormats.includes(format)) throw new ApiFailure('unsupported_operation', 501);
      return publishDownload(await adapter.teacherDownload(target, studentId, attachmentId, format), attachment, format, config.downloadDir);
    }, true);
  });

  app.post('/operations/:operationId/reconcile', async (request, reply) => {
    const { operationId } = operationParams.parse(request.params); const body = emptyBody.parse(request.body ?? {});
    const original = journal.get(operationId); if (!original) throw new ApiFailure('not_found', 404);
    requireOperationRole(original);
    reply.code(202);
    return enqueue(request.headers['idempotency-key'] as string | undefined, { route: `reconcile:${operationId}`, target: original.request.target, body }, async () => {
      if (original.stage !== 'outcome_unknown') throw new ApiFailure('state_conflict');
      await verifiedSession(adapter);
      const result = original.request.route.startsWith('teacher:') ? await teacherReconcile(original) : await adapter.reconcile(original);
      if (result.verdict !== 'unknown') await journal.update(original, result.verdict === 'succeeded' ? 'succeeded' : 'failed', { result });
      return result;
    }, true);
  });
  return app;
}

export async function startService(adapter: ClassroomAdapter, config = configFromEnv()) {
  const unlock = await daemonLock(config.stateDir);
  try {
    const token = await privateToken(config.stateDir);
    const app = await createService(adapter, config, token);
    await app.listen({ host: '127.0.0.1', port: config.port });
    return { app, close: async () => { try { await app.close(); } finally { await unlock(); } } };
  } catch (error) { await unlock(); throw error; }
}
