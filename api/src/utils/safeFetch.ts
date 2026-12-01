import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

// The server fetches URLs that administrators type in. Without care that is a way to make the server call things
// only it can reach (cloud metadata, internal admin pages). So: https only, no credentials in the URL, and the
// address is checked AT CONNECTION TIME (so DNS tricks cannot swap in an internal address afterwards).

/** True for any address a public GIS server would never use: loopback, private, link-local, carrier NAT, multicast... */
export function isBlockedIp(ip: string): boolean {
  const v = ip.trim().toLowerCase();
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedIp(mapped[1]);
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 169 && b === 254) || // link-local, incl. cloud metadata 169.254.169.254
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0 && v.startsWith('192.0.0.')) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (net.isIPv6(v)) {
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff') || v.startsWith('64:ff9b:');
  }
  return true; // not an IP at all: refuse
}

export function assertAllowedUrl(raw: string, allowPrivate: boolean): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('That is not a valid URL'); }
  if (u.username || u.password) throw new Error('Do not put a username or password in the URL; use the credentials field');
  if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:')) throw new Error('The URL must start with https://');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate) {
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) throw new Error('That address is not allowed');
    if (net.isIP(host) && isBlockedIp(host)) throw new Error('That address is not allowed');
  }
  return u;
}

const guardedLookup = (hostname: string, options: any, cb: (...a: any[]) => void) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs: any) => {
    if (err) return cb(err);
    const list = addrs as { address: string; family: number }[];
    const bad = list.find((a) => isBlockedIp(a.address));
    if (!list.length || bad) return cb(new Error('That address is not allowed'));
    return options?.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
};

export interface SafeResponse { status: number; contentType: string; body: Buffer }
export interface SafeFetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Tests and local development only. Never set in production. */
  allowPrivate?: boolean;
}

export async function safeFetch(rawUrl: string, o: SafeFetchOptions = {}): Promise<SafeResponse> {
  const allowPrivate = o.allowPrivate ?? process.env.GIS_ALLOW_PRIVATE === 'true';
  const maxBytes = o.maxBytes ?? 60 * 1024 * 1024;
  const agent = new Agent(allowPrivate ? {} : { connect: { lookup: guardedLookup as any } });
  let url = assertAllowedUrl(rawUrl, allowPrivate).toString();
  try {
    for (let hop = 0; hop <= (o.maxRedirects ?? 3); hop++) {
      const res = await undiciFetch(url, { headers: o.headers, redirect: 'manual', dispatcher: agent, signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel();
        url = assertAllowedUrl(new URL(res.headers.get('location')!, url).toString(), allowPrivate).toString(); // every hop is re-checked
        continue;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      const reader = res.body?.getReader();
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) { await reader.cancel(); throw new Error(`The response is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`); }
        chunks.push(Buffer.from(value));
      }
      return { status: res.status, contentType: res.headers.get('content-type') ?? '', body: Buffer.concat(chunks) };
    }
    throw new Error('Too many redirects');
  } finally {
    await agent.close().catch(() => undefined);
  }
}
