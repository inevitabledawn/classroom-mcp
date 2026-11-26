import { request as httpRequest } from 'node:http';
import Fastify from 'fastify';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { createMcpServer } from './mcp-server.js';
import { LocalClient } from './api-client.js';
import { workerMemory, memoryNotice, type WorkerMemory } from './worker-memory.js';

export type RemoteConfig = { resource: string; issuer: string; jwks: string } & (
  { subject: string; routes?: never } | { subject?: never; routes: Record<string, number> }
);

// One gateway runs as its worker's UID; a verified subject cannot select another worker.
export function createRemoteServer(config: RemoteConfig, client?: Pick<LocalClient, 'request'>, key?: JWTVerifyGetKey,
  memory: (port: number) => Promise<WorkerMemory | null> = workerMemory) {
  const resource = new URL(config.resource);
  for (const value of [config.resource, config.issuer, config.jwks]) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('invalid_oauth_configuration');
  }
  if (resource.pathname === '/' || (config.routes ?
    Array.isArray(config.routes) || typeof config.routes !== 'object' || Object.keys(config.routes).length === 0 || Object.keys(config.routes).length > 3 ||
    Object.entries(config.routes).some(([subject, port]) => !subject || !Number.isInteger(port) || port < 47331 || port > 47333) ||
    new Set(Object.values(config.routes)).size !== Object.keys(config.routes).length : !config.subject)) throw new Error('invalid_oauth_configuration');
  if (!config.routes) client ??= new LocalClient();
  const verifier = key ?? createRemoteJWKSet(new URL(config.jwks), { timeoutDuration: 5000 });
  const app = Fastify({ logger: false, bodyLimit: 262144, requestTimeout: 150000, trustProxy: '127.0.0.1' });
  const metadataPath = `/.well-known/oauth-protected-resource${resource.pathname}`;
  const challenge = `Bearer resource_metadata="${resource.origin}${metadataPath}", scope="classroom"`;
  const limits = new Map<string, { windowStart: number; requests: number; active: number }>();
  let ipWindowStart = Date.now();
  const ipRequests = new Map<string, number>();
  app.addHook('onRequest', async (request, reply) => {
    if (request.headers.host !== resource.host) return reply.code(403).send({ error: 'invalid_host' });
    const origin = request.headers.origin;
    if (origin && origin !== resource.origin && origin !== 'https://chatgpt.com') return reply.code(403).send({ error: 'invalid_origin' });
    reply.header('Cache-Control', 'no-store');
    if (Date.now() - ipWindowStart >= 60000) { ipWindowStart = Date.now(); ipRequests.clear(); }
    if (!ipRequests.has(request.ip) && ipRequests.size >= 4096) ipRequests.delete(ipRequests.keys().next().value!);
    const count = (ipRequests.get(request.ip) ?? 0) + 1;
    ipRequests.set(request.ip, count);
    if (count > 240) return reply.header('Retry-After', '60').code(429).send({ error: 'rate_limited' });
  });
  app.get(metadataPath, async () => ({ resource: config.resource, authorization_servers: [config.issuer], scopes_supported: ['classroom'], bearer_methods_supported: ['header'] }));
  app.route({ method: ['GET', 'POST', 'DELETE'], url: resource.pathname, handler: async (request, reply) => {
    const token = request.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!token || token.length > 8192) return reply.header('WWW-Authenticate', challenge).code(401).send({ error: 'invalid_token' });
    let payload;
    try {
      ({ payload } = await jwtVerify(token, verifier, { issuer: config.issuer, audience: config.resource, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'aud', 'iss'] }));
    } catch (error) {
      const code = (error as { code?: string }).code;
      const invalidToken = ['ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWS_INVALID', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JWKS_NO_MATCHING_KEY', 'ERR_JWT_INVALID'].includes(code ?? '');
      if (!invalidToken) return reply.header('Retry-After', '5').code(503).send({ error: 'identity_provider_unavailable' });
      return reply.header('WWW-Authenticate', challenge).code(401).send({ error: 'invalid_token' });
    }
    const port = config.routes && Object.hasOwn(config.routes, payload.sub!) ? config.routes[payload.sub!] : undefined;
    if (config.routes ? port === undefined : payload.sub !== config.subject) return reply.code(403).send({ error: 'access_denied' });
    if (typeof payload.scope !== 'string' || !payload.scope.split(' ').includes('classroom')) return reply.header('WWW-Authenticate', `${challenge}, error="insufficient_scope"`).code(403).send({ error: 'insufficient_scope' });
    let limit = limits.get(payload.sub!);
    if (!limit) { limit = { windowStart: Date.now(), requests: 0, active: 0 }; limits.set(payload.sub!, limit); }
    if (Date.now() - limit.windowStart >= 60000) { limit.windowStart = Date.now(); limit.requests = 0; }
    if (++limit.requests > 120) return reply.header('Retry-After', '60').code(429).send({ error: 'rate_limited' });
    if (limit.active >= 4) return reply.header('Retry-After', '5').code(429).send({ error: 'busy' });
    limit.active++;
    if (port !== undefined) {
      const body = request.body as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: { name?: unknown } } | undefined;
      const toolCall = body?.jsonrpc === '2.0' && body.method === 'tools/call' && (typeof body.id === 'string' || typeof body.id === 'number');
      try {
        const headers: Record<string, string> = { host: resource.host, authorization: `Bearer ${token}` };
        for (const name of ['accept', 'content-type', 'mcp-protocol-version']) {
          const value = request.headers[name]; if (typeof value === 'string') headers[name] = value;
        }
        // Only operator-configured loopback gateways receive the token; never follow redirects.
        const response = await new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
          const upstream = httpRequest({ hostname: '127.0.0.1', port, path: resource.pathname, method: request.method, headers,
            signal: AbortSignal.timeout(145000) }, async incoming => {
            try {
              const chunks: Buffer[] = []; let size = 0;
              for await (const chunk of incoming) {
                size += chunk.length;
                if (size > 16 * 1024 * 1024) throw new Error('response_too_large');
                chunks.push(Buffer.from(chunk));
              }
              if (!incoming.statusCode || (incoming.statusCode >= 300 && incoming.statusCode < 400)) throw new Error('unexpected_redirect');
              resolve({ status: incoming.statusCode, headers: incoming.headers, body: Buffer.concat(chunks) });
            } catch (error) { incoming.destroy(); reject(error); }
          });
          upstream.on('error', reject);
          upstream.end(request.method === 'POST' ? JSON.stringify(request.body) : undefined);
        });
        reply.code(response.status);
        for (const name of ['content-type', 'www-authenticate', 'retry-after', 'mcp-session-id']) {
          const value = response.headers[name]; if (value) reply.header(name, value);
        }
        if (toolCall && response.status === 200) {
          const usage = await memory(port).catch(() => null);
          if (usage && (body?.params?.name === 'health' || (!usage.stale && ['warning', 'critical'].includes(usage.pressure)))) {
            try {
              const result = JSON.parse(response.body.toString());
              if (Array.isArray(result.result?.content)) {
                result.result.content.push({ type: 'text', text: JSON.stringify(memoryNotice(usage)) });
                return reply.send(result);
              }
            } catch { /* Preserve the upstream response if it is not a JSON tool result. */ }
          }
        }
        return reply.send(response.body);
      } catch {
        const usage = await memory(port).catch(() => null);
        if (usage && toolCall) return reply.code(200).send({ jsonrpc: '2.0', id: body!.id, result: { isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: 'worker_unavailable', memory: memoryNotice(usage),
            advice: 'Report worker unavailability and this memory snapshot. The requested operation outcome is unverified; reconcile before retrying writes.' }) }] } });
        return reply.header('Retry-After', '5').code(503).send({ error: 'worker_unavailable', ...(usage ? { memory: memoryNotice(usage) } : {}) });
      }
      finally { limit.active--; }
    }
    const server = createMcpServer(client!);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      const headers = new Headers();
      for (const name of ['accept', 'content-type', 'mcp-protocol-version']) {
        const value = request.headers[name]; if (typeof value === 'string') headers.set(name, value);
      }
      const response = await transport.handleRequest(new Request(config.resource, { method: request.method, headers,
        ...(request.method === 'POST' ? { body: JSON.stringify(request.body) } : {}) }));
      reply.code(response.status);
      response.headers.forEach((value, name) => reply.header(name, value));
      return reply.send(await response.text());
    } finally { limit.active--; await server.close(); }
  } });
  app.setErrorHandler((_error, _request, reply) => reply.code(400).send({ error: 'invalid_request' }));
  return app;
}
