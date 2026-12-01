import crypto from 'crypto';

// Credentials for GIS servers must be stored, but never readable from the database or returned by the API.
// AES-256-GCM with a key that lives only in the environment (SECRETS_KEY = 32 random bytes, base64).
//   generate one with:  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
const key = (): Buffer | null => {
  const k = process.env.SECRETS_KEY;
  if (!k) return null;
  const b = Buffer.from(k, 'base64');
  return b.length === 32 ? b : null;
};

export const secretsConfigured = () => key() !== null;

export function encryptSecret(plain: string): string {
  const k = key();
  if (!k) throw new Error('SECRETS_KEY is not set (needs 32 random bytes, base64)');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join('.');
}

export function decryptSecret(blob: string): string {
  const k = key();
  if (!k) throw new Error('SECRETS_KEY is not set');
  const [v, iv, tag, ct] = blob.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unrecognised secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8'); // throws if tampered or the key changed
}
