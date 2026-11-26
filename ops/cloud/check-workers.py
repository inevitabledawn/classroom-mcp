"""Operator-only health/idle check; emit no token, account or course data."""
import os
from pathlib import Path
import re
import subprocess
import sys

idle = sys.argv[1:2] == ['--idle']
workers = sys.argv[2:] if idle else sys.argv[1:]
for worker in workers:
    match = re.fullmatch(r'classroom@([a-z][a-z0-9]{0,19})\.service', worker)
    if not match:
        raise ValueError('invalid_worker')
    tenant = match[1]
    config = dict(line.split('=', 1) for line in Path(f'/etc/classroom/{tenant}.env').read_text().splitlines() if '=' in line)
    code = """
import { LocalClient } from './dist/api-client.js';
const client = new LocalClient();
let ok = false;
for (let attempt = 0; attempt < 30; attempt++) {
  try {
    const health = await client.request('GET', '/health');
    if (health.status === 'ok' && (process.argv[1] !== 'idle' || health.queue?.pending === 0)) { ok = true; break; }
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 1000));
}
if (!ok) process.exit(1);
console.log('Authenticated worker check passed');
"""
    subprocess.run(['runuser', '-u', f'classroom-{tenant}', '--', '/opt/classroom/node/bin/node', '--input-type=module', '-e', code, 'idle' if idle else 'health'], env={**os.environ, **config}, check=True, timeout=150)
