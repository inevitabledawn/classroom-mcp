import { readFileSync } from 'node:fs';
import { createRemoteServer } from './remote-server.js';

if (process.env.CLASSROOM_ENABLE_CLOUD !== '1') throw new Error('cloud_paused_use_local_stdio');

const required = (name: string) => {
  const value = process.env[name]; if (!value) throw new Error(`missing_${name}`); return value;
};
const port = Number(required('CLASSROOM_REMOTE_PORT'));
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('invalid_port');
const binding = process.env.CLASSROOM_ROUTES_FILE
  ? { routes: JSON.parse(readFileSync(process.env.CLASSROOM_ROUTES_FILE, 'utf8')) as Record<string, number> }
  : { subject: required('CLASSROOM_SUBJECT') };
const app = createRemoteServer({ resource: required('CLASSROOM_RESOURCE'), issuer: required('CLASSROOM_ISSUER'), jwks: required('CLASSROOM_JWKS'), ...binding });
await app.listen({ host: '127.0.0.1', port });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { void app.close(); });
