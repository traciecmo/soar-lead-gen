// Server-only security primitives: password hashing, session tokens, CSRF, credential vault.
import { scryptSync, randomBytes, timingSafeEqual, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 12) throw new Error('Password must be at least 12 characters.');
  const salt = randomBytes(16);
  const key = scryptSync(pw, salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  try {
    const [alg, s, k] = String(stored || '').split('$');
    if (alg !== 'scrypt') return false;
    const key = scryptSync(String(pw), Buffer.from(s, 'base64'), 32, SCRYPT);
    const want = Buffer.from(k, 'base64');
    return want.length === key.length && timingSafeEqual(key, want);
  } catch { return false; }
}
// Constant work for unknown users so login timing does not reveal which emails exist.
const DUMMY = hashPassword('dummy-password-for-timing');
export const verifyAgainstDummy = (pw) => verifyPassword(pw, DUMMY);

// Temporary passwords: 4 groups of 5 from an alphabet with no look-alikes (no 0/O, 1/l/I), ~98 bits.
const SAFE = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generatePassword() {
  const out = [];
  while (out.length < 20) { for (const b of randomBytes(32)) if (b < SAFE.length * 4 && out.length < 20) out.push(SAFE[b % SAFE.length]); }
  return [0, 5, 10, 15].map((i) => out.slice(i, i + 5).join('')).join('-');
}
export const newToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (t) => createHash('sha256').update(String(t)).digest('hex');
export function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

// AES-256-GCM vault. Key from FI_VAULT_KEY (base64, 32 bytes). AAD binds each secret to its workspace
// and provider, so a ciphertext copied to another workspace will not decrypt.
export class Vault {
  // Accepts a 32-byte base64 key, or any secret of 32+ characters (e.g. a host-generated value),
  // which is stretched to 32 bytes with SHA-256.
  constructor(keyB64) {
    const raw = String(keyB64 || '');
    const key = Buffer.from(raw, 'base64');
    if (key.length === 32 && /^[A-Za-z0-9+/]+={0,2}$/.test(raw)) this.key = key;
    else if (raw.length >= 32) this.key = createHash('sha256').update(raw).digest();
    else throw new Error('FI_VAULT_KEY must be a 32-byte base64 key or a random secret of at least 32 characters.');
  }
  async encrypt(plain, aad) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(Buffer.from(aad));
    const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
    return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
  }
  async decrypt(blob, aad) {
    const [v, iv, tag, data] = String(blob).split(':');
    if (v !== 'v1') throw new Error('Unknown vault format');
    const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  }
}
// Development helper: create a local vault key file readable only by the current user.
export function devVaultKey(path) {
  if (existsSync(path)) return readFileSync(path, 'utf8').trim();
  mkdirSync(dirname(path), { recursive: true });
  const k = randomBytes(32).toString('base64');
  writeFileSync(path, k + '\n', { mode: 0o600 });
  return k;
}

// Redact anything that looks like a secret before it reaches logs.
export function redact(s) {
  return String(s)
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1[redacted]')
    .replace(/(api[_-]?key|token|secret|password)(["'=:\s]+)[^\s"',&]+/gi, '$1$2[redacted]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
}
