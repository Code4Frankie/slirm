import { auth } from './store.js';

export const API_URL = String(window.SLIRMS_CONFIG?.API_URL ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(status, message, body) { super(message); this.status = status; this.body = body; }
}

/** Builds the request address. With `staff`, a super admin's chosen state is added as ?state_id=. */
export function buildUrl(path, { query, staff } = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  if (staff && auth.user?.role === 'SUPER_ADMIN' && auth.scopeStateId) params.set('state_id', auth.scopeStateId);
  const qs = params.toString();
  return `${API_URL}/api/v1${path}${qs ? `?${qs}` : ''}`;
}

async function send(path, o) {
  const headers = {};
  if (o.json !== undefined) headers['Content-Type'] = 'application/json';
  if (o.staff && auth.token) headers.Authorization = `Bearer ${auth.token}`;
  const res = await fetch(buildUrl(path, o), {
    method: o.method ?? (o.json !== undefined || o.form ? 'POST' : 'GET'),
    headers,
    body: o.form ?? (o.json !== undefined ? JSON.stringify(o.json) : undefined),
  });
  if (res.status === 401 && o.staff) auth.signOut(); // expired or revoked: back to sign-in
  return res;
}

const safeJson = (t) => { try { return JSON.parse(t); } catch { return { error: t.slice(0, 200) }; } };

/**
 * api('/titles', { staff: true, query: { page: 1 } })
 * Options: method, query, json (a body), form (FormData), staff (send the token; default: public endpoint).
 */
export async function api(path, o = {}) {
  let res;
  try { res = await send(path, o); } catch { throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.'); }
  const text = await res.text();
  const body = text ? safeJson(text) : null;
  if (!res.ok) {
    if (body?.code === 'PASSWORD_CHANGE_REQUIRED') auth.markMustChangePassword();
    throw new ApiError(res.status, body?.error ?? res.statusText, body);
  }
  return body;
}

/** Fetch a file with the staff token and hand it to the browser as a download. */
export async function download(path, fileName, o = {}) {
  const res = await send(path, o);
  if (!res.ok) throw new ApiError(res.status, 'Download failed');
  const href = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href, download: fileName });
  a.click();
  URL.revokeObjectURL(href);
}

export const publicFileUrl = (apiPath) => `${API_URL}${apiPath}`;
