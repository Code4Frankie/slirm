import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { arcgisPageUrl, authHeaders, fetchSource, GisConn, redact, wfsPageUrl } from './connectors';

const poly = (i: number) => { const x = 8.539 + i * 0.0004, y = 7.732; return { type: 'Polygon', coordinates: [[[x, y], [x + 0.0003, y], [x + 0.0003, y + 0.0002], [x, y + 0.0002], [x, y]]] }; };
const features = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'Feature', properties: { PLOT_NO: `BN/MK/${100 + i}/2004`, OBJECTID: i + 1, OWNER: `Owner ${i}`, LANDUSE: 'Residential', LGA_NAME: 'Makurdi' }, geometry: poly(i) }));

interface Seen { url: string; headers: http.IncomingHttpHeaders }
function mock(handler: (u: URL, seen: Seen[]) => { status?: number; type?: string; body: string }) {
  const seen: Seen[] = [];
  return new Promise<{ base: string; seen: Seen[]; close: () => void }>((resolve) => {
    const s = http.createServer((q, r) => {
      const u = new URL(q.url!, 'http://x'); seen.push({ url: q.url!, headers: q.headers });
      const o = handler(u, seen); r.writeHead(o.status ?? 200, { 'Content-Type': o.type ?? 'application/json' }); r.end(o.body);
    }).listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, seen, close: () => s.close() }));
  });
}
const conn = (over: Partial<GisConn> & Pick<GisConn, 'type' | 'url'>): GisConn => ({ options: {}, auth: { type: 'NONE' }, ...over });
const priv = { allowPrivate: true };

test('ArcGIS: query URL asks for GeoJSON in WGS84, with paging, filter and token', () => {
  const u = new URL(arcgisPageUrl(conn({ type: 'ARCGIS', url: 'https://gis.example.org/arcgis/rest/services/Land/FeatureServer/0/', options: { where: "STATUS='Granted'", orderBy: 'OBJECTID' }, auth: { type: 'ARCGIS_TOKEN' }, secret: 'tok' }), 2000, 1000));
  assert.equal(u.pathname, '/arcgis/rest/services/Land/FeatureServer/0/query');
  assert.deepEqual(Object.fromEntries(u.searchParams), { where: "STATUS='Granted'", outFields: '*', returnGeometry: 'true', outSR: '4326', f: 'geojson', resultOffset: '2000', resultRecordCount: '1000', orderByFields: 'OBJECTID', token: 'tok' });
});

test('WFS: 2.0.0 and 1.1.0 use different parameter names', () => {
  const v2 = new URL(wfsPageUrl(conn({ type: 'WFS', url: 'https://gis.example.org/geoserver/wfs', options: { typeName: 'land:parcels' } }), 500, 250));
  assert.deepEqual([v2.searchParams.get('typeNames'), v2.searchParams.get('startIndex'), v2.searchParams.get('count'), v2.searchParams.get('srsName'), v2.searchParams.get('outputFormat')], ['land:parcels', '500', '250', 'EPSG:4326', 'application/json']);
  const v1 = new URL(wfsPageUrl(conn({ type: 'WFS', url: 'https://gis.example.org/wfs', options: { typeName: 'p', wfsVersion: '1.1.0' } }), 0, 100));
  assert.deepEqual([v1.searchParams.get('typeName'), v1.searchParams.get('maxFeatures'), v1.searchParams.has('count')], ['p', '100', false]);
});

test('credentials become the right headers; nothing without a secret', () => {
  assert.deepEqual(authHeaders({ auth: { type: 'BEARER' }, secret: 's' }), { Authorization: 'Bearer s' });
  assert.deepEqual(authHeaders({ auth: { type: 'BASIC', username: 'u' }, secret: 'p' }), { Authorization: 'Basic ' + Buffer.from('u:p').toString('base64') });
  assert.deepEqual(authHeaders({ auth: { type: 'HEADER', headerName: 'X-Api-Key' }, secret: 'k' }), { 'X-Api-Key': 'k' });
  assert.deepEqual(authHeaders({ auth: { type: 'BEARER' } }), {});
  assert.deepEqual(authHeaders({ auth: { type: 'ARCGIS_TOKEN' }, secret: 'k' }), {}); // that one travels in the URL
});

test('errors never carry credentials', () => {
  assert.equal(redact('failed: https://x/query?f=geojson&token=abc123&where=1', 'abc123'), 'failed: https://x/query?f=geojson&token=***&where=1');
  assert.equal(redact('bad credential hunter2 rejected', 'hunter2'), 'bad credential *** rejected');
});

test('ArcGIS: pages through the whole layer', async () => {
  const all = features(7);
  const s = await mock((u) => {
    const off = Number(u.searchParams.get('resultOffset')), n = Number(u.searchParams.get('resultRecordCount'));
    return { body: JSON.stringify({ type: 'FeatureCollection', features: all.slice(off, off + n), exceededTransferLimit: off + n < all.length }) };
  });
  try {
    const t = await fetchSource(conn({ type: 'ARCGIS', url: s.base + '/FeatureServer/0', options: { pageSize: 3 } }), priv);
    assert.equal(s.seen.length, 3); // 3 + 3 + 1
    assert.deepEqual(t.rows.map((r) => r.rowNumber), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(t.rows[6].data.PLOT_NO, 'BN/MK/106/2004');
    assert.ok(t.hasGeometry && t.rows[0].geo!.areaSqm > 400);
    assert.deepEqual(t.headers, ['PLOT_NO', 'OBJECTID', 'OWNER', 'LANDUSE', 'LGA_NAME']);
  } finally { s.close(); }
});

test('ArcGIS: credentials reach the server (header or token) and an error body is reported, not swallowed', async () => {
  const s = await mock((u) => (u.searchParams.get('token') === 'bad' ? { body: JSON.stringify({ error: { code: 498, message: 'Invalid token' } }) } : { body: JSON.stringify({ type: 'FeatureCollection', features: features(2) }) }));
  try {
    await fetchSource(conn({ type: 'ARCGIS', url: s.base + '/L/0', auth: { type: 'BEARER' }, secret: 'abc' }), priv);
    assert.equal(s.seen[0].headers.authorization, 'Bearer abc');
    await assert.rejects(fetchSource(conn({ type: 'ARCGIS', url: s.base + '/L/0', auth: { type: 'ARCGIS_TOKEN' }, secret: 'bad' }), priv), /GIS server error: Invalid token/);
  } finally { s.close(); }
});

test('WFS: pages with startIndex/count', async () => {
  const all = features(5);
  const s = await mock((u) => { const i = Number(u.searchParams.get('startIndex')), n = Number(u.searchParams.get('count')); return { body: JSON.stringify({ type: 'FeatureCollection', features: all.slice(i, i + n) }) }; });
  try {
    const t = await fetchSource(conn({ type: 'WFS', url: s.base + '/wfs', options: { typeName: 'land:parcels', pageSize: 2 } }), priv);
    assert.equal(t.rows.length, 5);
    assert.equal(s.seen.length, 3);
  } finally { s.close(); }
});

test('plain URL: a GeoJSON file or a CSV file', async () => {
  const s = await mock((u) => (u.pathname.endsWith('.csv') ? { type: 'text/csv', body: 'file_no,lga,land_use\nBN1,Makurdi,Residential\nBN2,Makurdi,Commercial\n' } : { body: JSON.stringify({ type: 'FeatureCollection', features: features(4) }) }));
  try {
    assert.equal((await fetchSource(conn({ type: 'URL', url: s.base + '/titles.geojson' }), priv)).rows.length, 4);
    const csv = await fetchSource(conn({ type: 'URL', url: s.base + '/titles.csv' }), priv);
    assert.deepEqual([csv.rows.length, csv.hasGeometry, csv.headers], [2, false, ['file_no', 'lga', 'land_use']]);
  } finally { s.close(); }
});

test('helpful messages for the common mistakes', async () => {
  const s = await mock((u) => (u.pathname === '/xml' ? { type: 'text/xml', body: '<ServiceException>bad typeName</ServiceException>' } : u.pathname.startsWith('/empty') ? { body: JSON.stringify({ features: [] }) } : u.pathname.startsWith('/500') ? { status: 500, body: 'oops' } : { body: JSON.stringify({ features: features(30) }) }));
  try {
    await assert.rejects(fetchSource(conn({ type: 'WFS', url: s.base + '/xml', options: { typeName: 'x' } }), priv), /did not return GeoJSON.*XML/);
    await assert.rejects(fetchSource(conn({ type: 'ARCGIS', url: s.base + '/empty' }), priv), /no features/);
    await assert.rejects(fetchSource(conn({ type: 'ARCGIS', url: s.base + '/500' }), priv), /answered 500/);
    await assert.rejects(fetchSource(conn({ type: 'ARCGIS', url: s.base + '/many', options: { pageSize: 100 } }), { ...priv, maxRows: 10 }), /Too many features/);
  } finally { s.close(); }
});

test('public internet rules apply by default: an internal address is refused', async () => {
  await assert.rejects(fetchSource(conn({ type: 'URL', url: 'http://127.0.0.1:9/x' })), /https|not allowed/);
  await assert.rejects(fetchSource(conn({ type: 'URL', url: 'https://169.254.169.254/latest/meta-data' })), /not allowed/);
});
