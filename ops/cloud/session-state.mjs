import { z } from 'zod';

export const maxSessionBytes = 1024 * 1024;
const googleDomain = value => /^(?:[a-z0-9-]+\.)*google\.com$/.test(value.replace(/^\./, ''));
const cookie = z.strictObject({
  name: z.string().min(1).max(1024), value: z.string().max(16384),
  domain: z.string().refine(googleDomain), path: z.string().startsWith('/').max(2048),
  expires: z.number().finite(), httpOnly: z.boolean(), secure: z.literal(true),
  sameSite: z.enum(['Strict', 'Lax', 'None']),
  partitionKey: z.string().url().refine(value => {
    const url = new URL(value);
    return url.protocol === 'https:' && googleDomain(url.hostname);
  }).optional(),
});
const bundleSchema = z.strictObject({
  version: z.literal(1), createdAt: z.number().int(), accountId: z.string().regex(/^[a-f0-9]{64}$/),
  cookies: z.array(cookie).min(1).max(300),
});

export function validateBundle(value, now = Date.now()) {
  const bundle = bundleSchema.parse(value);
  if (bundle.createdAt > now + 60_000 || now - bundle.createdAt > 10 * 60_000) throw new Error('session_bundle_expired');
  if (Buffer.byteLength(JSON.stringify(bundle)) > maxSessionBytes) throw new Error('session_bundle_too_large');
  return bundle;
}

export function makeBundle(cookies, accountId) {
  // shortcut: only Google HTTPS cookies are transferred; add other storage only after a proven need.
  return validateBundle({ version: 1, createdAt: Date.now(), accountId,
    cookies: cookies.filter(cookie => googleDomain(cookie.domain) && cookie.secure) });
}

export async function readBundle(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += Buffer.byteLength(chunk);
    if (size > maxSessionBytes) throw new Error('session_bundle_too_large');
    chunks.push(Buffer.from(chunk));
  }
  return validateBundle(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}
