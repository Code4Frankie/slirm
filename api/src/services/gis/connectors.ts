import { SourceRow, SourceTable, featureRows, readSource } from '../importReader';
import { safeFetch } from '../../utils/safeFetch';
import { AppError } from '../../utils/http';

export const GIS_TYPES = ['ARCGIS', 'WFS', 'URL'] as const;
export const AUTH_TYPES = ['NONE', 'BEARER', 'BASIC', 'HEADER', 'ARCGIS_TOKEN'] as const;
export const MAX_SYNC_ROWS = 100_000;

export interface GisConn {
  type: (typeof GIS_TYPES)[number];
  url: string;
  options: { where?: string; outFields?: string; orderBy?: string; pageSize?: number; typeName?: string; wfsVersion?: '1.1.0' | '2.0.0'; format?: 'geojson' | 'csv' };
  auth: { type: (typeof AUTH_TYPES)[number]; headerName?: string; username?: string };
  secret?: string;
}

const DEFAULT_PAGE = 1000;

/** ArcGIS REST: <layer>/query returning GeoJSON in WGS84, one page at a time. */
export function arcgisPageUrl(c: GisConn, offset: number, size: number): string {
  const u = new URL(c.url.replace(/\/+$/, '') + '/query');
  u.searchParams.set('where', c.options.where || '1=1');
  u.searchParams.set('outFields', c.options.outFields || '*');
  u.searchParams.set('returnGeometry', 'true');
  u.searchParams.set('outSR', '4326');
  u.searchParams.set('f', 'geojson');
  u.searchParams.set('resultOffset', String(offset));
  u.searchParams.set('resultRecordCount', String(size));
  if (c.options.orderBy) u.searchParams.set('orderByFields', c.options.orderBy);
  if (c.auth.type === 'ARCGIS_TOKEN' && c.secret) u.searchParams.set('token', c.secret);
  return u.toString();
}

/** OGC WFS GetFeature as GeoJSON in WGS84. */
export function wfsPageUrl(c: GisConn, start: number, size: number): string {
  const u = new URL(c.url);
  const v = c.options.wfsVersion ?? '2.0.0';
  u.searchParams.set('service', 'WFS');
  u.searchParams.set('version', v);
  u.searchParams.set('request', 'GetFeature');
  u.searchParams.set(v === '2.0.0' ? 'typeNames' : 'typeName', c.options.typeName ?? '');
  u.searchParams.set('outputFormat', 'application/json');
  u.searchParams.set('srsName', 'EPSG:4326');
  u.searchParams.set('startIndex', String(start));
  u.searchParams.set(v === '2.0.0' ? 'count' : 'maxFeatures', String(size));
  return u.toString();
}

export function authHeaders(c: Pick<GisConn, 'auth' | 'secret'>): Record<string, string> {
  if (!c.secret) return {};
  switch (c.auth.type) {
    case 'BEARER': return { Authorization: `Bearer ${c.secret}` };
    case 'BASIC': return { Authorization: `Basic ${Buffer.from(`${c.auth.username ?? ''}:${c.secret}`).toString('base64')}` };
    case 'HEADER': return c.auth.headerName ? { [c.auth.headerName]: c.secret } : {};
    default: return {};
  }
}

/** Error text is shown in the UI and stored on the run: never let a credential or token leak into it. */
export const redact = (msg: string, secret?: string) => {
  let out = msg.replace(/([?&]token=)[^&\s]+/gi, '$1***');
  if (secret && secret.length >= 4) out = out.split(secret).join('***');
  return out;
};

export interface FetchOptions { maxRows?: number; pageSize?: number; maxPages?: number; allowPrivate?: boolean }

async function getJson(url: string, c: GisConn, o: FetchOptions): Promise<any> {
  const res = await safeFetch(url, { headers: { Accept: 'application/json', ...authHeaders(c) }, allowPrivate: o.allowPrivate });
  if (res.status < 200 || res.status >= 300) throw new Error(`The GIS server answered ${res.status}`);
  const text = res.body.toString('utf8');
  try { return JSON.parse(text); } catch {
    const hint = /xml|html/i.test(res.contentType) ? ' It sent XML/HTML instead (check the URL, layer or typeName).' : '';
    throw new Error(`The GIS server did not return GeoJSON.${hint}`);
  }
}

/** Reads a GIS source into rows. Pages through ArcGIS/WFS; a plain URL is a single GeoJSON or CSV file. */
export async function fetchSource(c: GisConn, o: FetchOptions = {}): Promise<SourceTable> {
  const maxRows = o.maxRows ?? MAX_SYNC_ROWS;
  const size = Math.min(o.pageSize ?? c.options.pageSize ?? DEFAULT_PAGE, maxRows);
  const maxPages = o.maxPages ?? 500;
  try {
    if (c.type === 'URL') {
      const res = await safeFetch(c.url, { headers: authHeaders(c), allowPrivate: o.allowPrivate });
      if (res.status < 200 || res.status >= 300) throw new Error(`The GIS server answered ${res.status}`);
      const isCsv = c.options.format === 'csv' || (!c.options.format && (/csv/i.test(res.contentType) || /\.csv(\?|$)/i.test(c.url)));
      const t = await readSource(res.body, isCsv ? 'file.csv' : 'file.geojson');
      if (t.rows.length > maxRows) throw new Error(`Too many rows (${t.rows.length}); the limit is ${maxRows}`);
      return t;
    }

    const rows: SourceRow[] = [];
    const headers = new Set<string>();
    let problems = 0;
    for (let page = 0; page < maxPages; page++) {
      const offset = rows.length;
      const url = c.type === 'ARCGIS' ? arcgisPageUrl(c, offset, size) : wfsPageUrl(c, offset, size);
      const j = await getJson(url, c, o);
      if (j?.error) throw new Error(`GIS server error: ${j.error.message ?? JSON.stringify(j.error).slice(0, 200)}`);
      const features: any[] = Array.isArray(j?.features) ? j.features : [];
      const part = featureRows(features, offset);
      rows.push(...part.rows);
      part.headers.forEach((h) => headers.add(h));
      problems += part.problems;
      if (rows.length > maxRows) throw new Error(`Too many features (more than ${maxRows}). Narrow the query with a WHERE filter.`);
      const more = c.type === 'ARCGIS'
        ? features.length > 0 && (j.exceededTransferLimit === true || j.properties?.exceededTransferLimit === true || features.length >= size)
        : features.length >= size;
      if (!more || rows.length >= maxRows && o.maxRows) break;
    }
    if (rows.length === 0) throw new Error('The GIS server returned no features.');
    if (problems === rows.length) throw new Error('None of the features had usable geometry (coordinates must be WGS84).');
    return { format: 'geojson', headers: [...headers], rows, hasGeometry: true, geometryProblems: problems };
  } catch (e: any) {
    if (e instanceof AppError) throw e;
    throw new Error(redact(e?.message ?? 'Could not reach the GIS server', c.secret));
  }
}
