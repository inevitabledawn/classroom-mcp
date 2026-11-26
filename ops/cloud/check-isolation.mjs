import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

assert.equal(process.getuid(), 0);
const root = '/var/lib/classroom/tenants';
const pilot = (await readFile(`${root}/pilot/state/token`, 'utf8')).trim();
const isolation = (await readFile(`${root}/isolation/state/token`, 'utf8')).trim();
assert.notEqual(pilot, isolation);
const request = (port, token, extra = {}) => fetch(`http://127.0.0.1:${port}/health`, {
  headers: { Authorization: `Bearer ${token}`, ...extra }, signal: AbortSignal.timeout(5000),
});
assert.equal((await request(47231, pilot)).status, 200);
assert.equal((await request(47232, isolation)).status, 200);
assert.equal((await request(47232, pilot)).status, 401);
assert.equal((await request(47231, isolation)).status, 401);
assert.notEqual((await request(47231, pilot, { Origin: 'https://evil.invalid' })).status, 200);
for (const [user, other] of [['pilot', 'isolation'], ['isolation', 'pilot']]) {
  for (const port of (other === 'pilot' ? [47231, 5901, 6081] : [47232, 5902, 6082])) {
    assert.throws(() => execFileSync('runuser', ['-u', `classroom-${user}`, '--', '/opt/classroom/node/bin/node', '-e', `const s=require('net').connect(${port},'127.0.0.1');s.setTimeout(2000);s.on('connect',()=>process.exit(0));s.on('error',()=>process.exit(1));s.on('timeout',()=>process.exit(1));`], { stdio: 'pipe' }));
  }
  assert.throws(() => execFileSync('runuser', ['-u', `classroom-${user}`, '--', 'cat', `${root}/${other}/state/token`], { stdio: 'pipe' }));
  assert.throws(() => execFileSync('runuser', ['-u', `classroom-${user}`, '--', 'curl', '--fail', '--silent', '--max-time', '3', '-H', 'Metadata-Flavor: Google', 'http://169.254.169.254/computeMetadata/v1/instance/id'], { stdio: 'pipe' }));
}
console.log(JSON.stringify({ ownHealth: true, crossTokenDenied: true, crossFilesDenied: true, crossPortsDenied: true, crossOriginDenied: true, metadataDenied: true }));
