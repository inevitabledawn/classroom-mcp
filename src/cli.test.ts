import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';

test('MCP config is pure JSON with absolute paths and only connection environment', async () => {
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [resolve('dist/cli.js'), 'mcp-config'], {
    cwd: '/', env: { ...process.env, CLASSROOM_STATE_DIR: '/tmp/classroom test state', CLASSROOM_PORT: '49991', PRIVATE_TEST_SECRET: 'must-not-export' },
  });
  assert.equal(stderr, '');
  const config = JSON.parse(stdout).mcpServers['classroom-local'];
  assert.equal(config.command, process.execPath);
  assert.deepEqual(config.args, [resolve('dist/mcp.js')]);
  assert.deepEqual(config.env, { CLASSROOM_ROLE: 'student', CLASSROOM_STATE_DIR: '/tmp/classroom test state', CLASSROOM_PORT: '49991' });
  assert.ok(!stdout.includes('must-not-export'));
});
