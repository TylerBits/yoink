// Discord interaction signatures: Ed25519 via Web Crypto, no dependencies.

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
let cached: { pem: string; key: ReturnType<typeof crypto.subtle.importKey> } | null = null;

/** Returns the raw body when the signature is valid, else null. */
export async function verifyDiscordRequest(req: Request, publicKey: string): Promise<string | null> {
  const signature = req.headers.get('x-signature-ed25519');
  const timestamp = req.headers.get('x-signature-timestamp');
  const body = await req.text();
  if (!signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature)) return null;
  if (cached?.pem !== publicKey) {
    cached = { pem: publicKey, key: crypto.subtle.importKey('raw', hex(publicKey), { name: 'Ed25519' }, false, ['verify']) };
  }
  const ok = await crypto.subtle.verify('Ed25519', await cached.key, hex(signature), new TextEncoder().encode(timestamp + body));
  return ok ? body : null;
}

/** Constant-time string comparison for the sync bearer token. */
export function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
