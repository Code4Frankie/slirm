import 'dotenv/config';
import crypto from 'crypto';

// Read straight from the environment so these helpers do not need the full app config (and stay unit-testable).
const cloudinaryUrl = () => process.env.CLOUDINARY_URL;

export interface CloudinaryConfig { cloudName: string; apiKey: string; apiSecret: string }

/** CLOUDINARY_URL looks like cloudinary://<api_key>:<api_secret>@<cloud_name> */
export function parseCloudinaryUrl(url: string | undefined): CloudinaryConfig | null {
  const m = url?.trim().match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
  return m ? { apiKey: m[1], apiSecret: m[2], cloudName: m[3] } : null;
}

/** Cloudinary signature: SHA-1 of the sorted "k=v&k=v" parameters followed directly by the API secret. */
export function signCloudinary(params: Record<string, string | number>, secret: string): string {
  const base = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return crypto.createHash('sha1').update(base + secret).digest('hex');
}

export const cloudinaryEnabled = () => parseCloudinaryUrl(cloudinaryUrl()) !== null;

/** Uploads a PDF as a raw asset and returns its secure URL. Throws on failure; callers treat it as best effort. */
export async function uploadPdf(buffer: Buffer, fileName: string, folder = 'slirms/receipts'): Promise<string> {
  const cfg = parseCloudinaryUrl(cloudinaryUrl());
  if (!cfg) throw new Error('Cloudinary is not configured');
  const timestamp = Math.floor(Date.now() / 1000);
  const signed = { folder, overwrite: 'true', public_id: fileName, timestamp };
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(buffer)], { type: 'application/pdf' }), fileName);
  form.set('api_key', cfg.apiKey);
  form.set('signature', signCloudinary(signed, cfg.apiSecret));
  for (const [k, v] of Object.entries(signed)) form.set(k, String(v));
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/raw/upload`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(20_000),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || !json.secure_url) throw new Error(`Cloudinary upload failed: ${json?.error?.message ?? res.statusText}`);
  return json.secure_url;
}
