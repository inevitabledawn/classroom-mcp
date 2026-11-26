import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { replaceDirectory } from './replace-directory.mjs';

const source = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const build = join(source, 'build');
const target = join(build, 'codex-plugin');
await mkdir(build, { recursive: true });
const temp = await mkdtemp(join(build, '.codex-plugin-'));
try {
  const plugin = join(temp, 'plugins', 'classroom-local');
  await mkdir(plugin, { recursive: true });
  for (const name of ['plugin', 'dist', 'node_modules', 'native']) {
    if (name === 'plugin') await cp(join(source, name), plugin, { recursive: true, dereference: true });
    else await cp(join(source, name), join(plugin, name), { recursive: true, dereference: true });
  }
  await cp(join(source, 'package.json'), join(plugin, 'package.json'));
  if (!(await stat(join(plugin, 'node_modules', 'node', 'bin', 'node'))).isFile()) throw new Error('node_runtime_missing');
  if (!(await stat(join(plugin, 'dist', 'mcp.js'))).isFile()) throw new Error('mcp_build_missing');
  const manifest = JSON.parse(await readFile(join(plugin, '.codex-plugin', 'plugin.json'), 'utf8'));
  if (manifest.name !== 'classroom-local' || manifest.mcpServers !== './.mcp.json') throw new Error('plugin_manifest_invalid');
  const catalog = join(temp, '.agents', 'plugins');
  await mkdir(catalog, { recursive: true });
  await writeFile(join(catalog, 'marketplace.json'), JSON.stringify({
    name: 'classroom-local',
    interface: { displayName: 'Classroom MCP' },
    plugins: [{ name: 'classroom-local', source: { source: 'local', path: './plugins/classroom-local' },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }]
  }, null, 2) + '\n');
  await replaceDirectory(temp, target);
  process.stdout.write(`${target}\n`);
} catch (error) {
  await rm(temp, { recursive: true, force: true });
  throw error;
}
