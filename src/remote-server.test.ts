import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { createRemoteServer } from './remote-server.js';

test('remote MCP validates identity, audience, expiry and scope before dispatch', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const config = { resource: 'https://classroom.example/mcp', issuer: 'https://identity.example/realm', jwks: 'https://identity.example/keys', subject: 'owner' };
  let calls = 0;
  let issuerAvailable = true;
  const app = createRemoteServer(config, { request: async () => { calls++; return { status: 'ok' }; } }, async () => { if (!issuerAvailable) throw new Error('issuer_unavailable'); return publicKey; });
  const sign = (claims: Record<string, unknown> = {}) => new SignJWT({ sub: 'owner', iss: config.issuer, aud: config.resource, scope: 'classroom', iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+300, ...claims }).setProtectedHeader({ alg: 'RS256' }).sign(privateKey);
  const send = (token?: string, host = 'classroom.example', origin?: string) => app.inject({ method: 'POST', url: '/mcp', headers: { host, accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}) }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'health', arguments: {} } } });
  try {
    assert.equal((await send()).statusCode, 401);
    assert.match((await send()).headers['www-authenticate'] as string, /oauth-protected-resource\/mcp/);
    for (const claims of [{ aud: 'wrong' }, { iss: 'wrong' }, { exp: 1 }]) assert.equal((await send(await sign(claims))).statusCode, 401);
    for (const claims of [{ sub: 'other-user' }, { scope: 'openid' }]) assert.equal((await send(await sign(claims))).statusCode, 403);
    assert.equal((await send(await sign(), 'evil.example')).statusCode, 403);
    assert.equal((await send(await sign(), 'classroom.example', 'https://evil.example')).statusCode, 403);
    assert.equal(calls, 0);
    for (let n = 0; n < 121; n++) assert.equal((await send()).statusCode, 401);
    const result = await send(await sign());
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(JSON.parse(result.json().result.content[0].text).status, 'ok');
    assert.equal(calls, 1);
    const metadata = await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource/mcp', headers: { host: 'classroom.example' } });
    assert.equal(metadata.json().resource, config.resource);
    issuerAvailable = false;
    assert.equal((await send(await sign())).statusCode, 503);
  } finally { await app.close(); }
});

test('shared endpoint routes verified subjects to separate subject-bound gateways', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const oauth = { resource: 'https://classroom.example/mcp', issuer: 'https://identity.example/realm', jwks: 'https://identity.example/keys' };
  const calls: string[] = [];
  const workers = ['alice', 'bob'].map(subject => createRemoteServer({ ...oauth, subject }, { request: async () => { calls.push(subject); return { status: subject }; } }, async () => publicKey));
  const router = createRemoteServer({ ...oauth, routes: { alice: 47331, bob: 47332 } }, undefined, async () => publicKey);
  const sign = (sub: string, aud = oauth.resource) => new SignJWT({ sub, iss: oauth.issuer, aud, scope: 'classroom' }).setIssuedAt().setExpirationTime('5m').setProtectedHeader({ alg: 'RS256' }).sign(privateKey);
  const send = (token: string) => router.inject({ method: 'POST', url: '/mcp', headers: { host: 'classroom.example', authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'health', arguments: {} } } });
  try {
    for (const [index, worker] of workers.entries()) await worker.listen({ host: '127.0.0.1', port: 47331 + index });
    assert.equal((await send(await sign('unknown'))).statusCode, 403);
    assert.equal((await send(await sign('__proto__'))).statusCode, 403);
    assert.equal((await send(await sign('alice', 'wrong'))).statusCode, 401);
    assert.deepEqual(calls, []);
    for (const subject of ['alice', 'bob']) {
      const result = await send(await sign(subject));
      assert.equal(result.statusCode, 200, result.body);
      assert.equal(JSON.parse(result.json().result.content[0].text).status, subject);
    }
    assert.deepEqual(calls, ['alice', 'bob']);
    await workers[1]!.close();
    const unavailable = await send(await sign('bob'));
    assert.equal(unavailable.statusCode, 503);
    assert.equal(unavailable.json().error, 'worker_unavailable');
    assert.equal((await send(await sign('alice'))).statusCode, 200);
  } finally { await router.close(); for (const worker of workers) await worker.close(); }
});

test('routing rejects empty, duplicate and non-gateway destinations', () => {
  const oauth = { resource: 'https://classroom.example/mcp', issuer: 'https://identity.example/realm', jwks: 'https://identity.example/keys' };
  for (const routes of [{}, { alice: 80 }, { alice: 47331, bob: 47331 }, { alice: 47334 }, { alice: NaN }]) {
    assert.throws(() => createRemoteServer({ ...oauth, routes } as Parameters<typeof createRemoteServer>[0]), /invalid_oauth_configuration/);
  }
});

test('router starts without any local worker configuration', async () => {
  const previous = process.env.CLASSROOM_STATE_DIR;
  process.env.CLASSROOM_STATE_DIR = 'invalid-worker-path';
  try {
    const app = createRemoteServer({ resource: 'https://classroom.example/mcp', issuer: 'https://identity.example/realm', jwks: 'https://identity.example/keys', routes: { alice: 47331 } });
    try {
      const result = await app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource/mcp', headers: { host: 'classroom.example' } });
      assert.equal(result.statusCode, 200);
    } finally { await app.close(); }
    assert.throws(() => createRemoteServer({ resource: 'https://classroom.example/mcp', issuer: 'https://identity.example/realm', jwks: 'https://identity.example/keys', subject: 'alice' }), /configured paths must be absolute/);
  } finally {
    if (previous === undefined) delete process.env.CLASSROOM_STATE_DIR;
    else process.env.CLASSROOM_STATE_DIR = previous;
  }
});

test('authenticated MCP reports worker memory on health, pressure and upstream failure', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const oauth = { resource: 'https://classroom.example/mcp', issuer: 'https://identity.example/realm', jwks: 'https://identity.example/keys' };
  const usage = { observedAt: new Date().toISOString(), state: 'active', result: 'success', usedBytes: 950, limitBytes: 1000, percent: 95, pressure: 'critical' as 'critical' | 'normal', lastOomAt: null as string | null, stale: false };
  let diagnosticReads = 0;
  const worker = createRemoteServer({ ...oauth, subject: 'alice' }, { request: async () => ({ status: 'ok' }) }, async () => publicKey);
  const router = createRemoteServer({ ...oauth, routes: { alice: 47333 } }, undefined, async () => publicKey, async port => {
    assert.equal(port, 47333); diagnosticReads++; return usage;
  });
  const sign = (sub: string) => new SignJWT({ sub, iss: oauth.issuer, aud: oauth.resource, scope: 'classroom' }).setIssuedAt().setExpirationTime('5m').setProtectedHeader({ alg: 'RS256' }).sign(privateKey);
  const send = (token: string, name = 'session') => router.inject({ method: 'POST', url: '/mcp', headers: { host: 'classroom.example', authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }, payload: { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: {} } } });
  try {
    await worker.listen({ host: '127.0.0.1', port: 47333 });
    assert.equal((await send(await sign('other'))).statusCode, 403);
    assert.equal(diagnosticReads, 0);
    const token = await sign('alice');
    let response = await send(token);
    assert.equal(response.json().result.content.length, 2);
    assert.equal(JSON.parse(response.json().result.content[1].text).pressure, 'critical');
    usage.pressure = 'normal';
    assert.equal((await send(token)).json().result.content.length, 1);
    assert.equal((await send(token, 'health')).json().result.content.length, 2);
    usage.stale = true; usage.pressure = 'critical';
    assert.equal((await send(token)).json().result.content.length, 1);
    await worker.close(); usage.state = 'failed'; usage.lastOomAt = new Date().toISOString();
    response = await send(token);
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().id, 7);
    assert.equal(response.json().result.isError, true);
    const report = JSON.parse(response.json().result.content[0].text);
    assert.equal(report.error, 'worker_unavailable');
    assert.equal(report.memory.stale, true);
    assert.equal(report.memory.lastOomAt, usage.lastOomAt);
  } finally { await router.close(); await worker.close(); }
});
