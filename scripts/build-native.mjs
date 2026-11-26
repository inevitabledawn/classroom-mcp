import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform === 'linux') {
  for (const command of ['pdfinfo', 'pdftotext', 'pdftoppm']) execFileSync(command, ['-v'], { stdio: 'ignore' });
  process.exit(0);
}
if (process.platform !== 'darwin') throw new Error(`unsupported_platform:${process.platform}`);
const architecture = { arm64: 'arm64', x64: 'x86_64' }[process.arch];
if (!architecture) throw new Error(`unsupported_macos_arch:${process.arch}`);
const directory = join(root, 'native', 'bin');
const target = `${architecture}-apple-macos13.5`;
await mkdir(directory, { recursive: true });
for (const helper of ['extract-pdf', 'extract-image']) {
  const source = join(root, 'native', `${helper}.swift`);
  // Keep the target in the cache key so changing the deployment target rebuilds the helper.
  const digest = createHash('sha256').update(await readFile(source)).update(target).digest('hex');
  const executable = join(directory, helper);
  try {
    if ((await stat(executable)).isFile() && (await readFile(`${executable}.sha256`, 'utf8')) === digest) continue;
  } catch {}
  execFileSync('/usr/bin/xcrun', ['swiftc', '-O', '-target', target, source, '-o', executable], { stdio: 'inherit' });
  await writeFile(`${executable}.sha256`, digest);
}
