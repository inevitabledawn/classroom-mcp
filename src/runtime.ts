import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Role } from './private.js';

export const version = '0.5.3';
export const externalMutation = (method: string, path: string) => {
  const pathname = path.split(/[?#]/, 1)[0];
  return method === 'POST' && (/\/submission\/(?:attachments|turn-in)$|\/submissions\/[^/]+\/(?:grade|return)$/.test(pathname) || /^\/teacher\/courses\/[^/]+\/assignments$/.test(pathname));
};
export async function runtimeHeaders(role: Role) {
  return { 'x-classroom-role': role, 'x-classroom-build': (await runtimeIdentity()).buildId };
}
let identity: Promise<{ version: string; buildId: string }> | undefined;
export function runtimeIdentity() {
  return identity ??= (async () => {
    const dist = dirname(fileURLToPath(import.meta.url));
    const root = dirname(dist);
    const files = (await readdir(dist)).filter(name => name.endsWith('.js') && !name.endsWith('.test.js') && !name.endsWith('-fixture.js')).map(name => `dist/${name}`);
    files.push('package.json', 'native/extract-pdf.swift', 'native/extract-pdf.py', 'native/extract-office.py', 'native/extract-image.swift');
    const hash = createHash('sha256');
    for (const name of files.sort()) hash.update(name).update('\0').update(await readFile(join(root, name))).update('\0');
    return { version, buildId: hash.digest('hex') };
  })();
}
