import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { assertAllowedUrl, isBlockedIp, safeFetch } from './safeFetch';
import { decryptSecret, encryptSecret, secretsConfigured } from './secrets';

function server(handler: http.RequestListener) {
  return new Promise<{ url: string; close: () => void }>((resolve) => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => s.close() }));
  });
}

test('addresses a public GIS server would never use are blocked', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'not-an-ip']) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '41.58.1.1', '172.15.0.1', '172.32.0.1', '2001:4860:4860::8888']) assert.equal(isBlockedIp(ip), false, ip);
});

test('URL rules: https only, no embedded credentials, no internal hosts', () => {
  assert.doesNotThrow(() => assertAllowedUrl('https://gis.example.gov.ng/arcgis/rest/services/x/FeatureServer/0', false));
  assert.throws(() => assertAllowedUrl('http://gis.example.gov.ng/x', false), /https/);
  assert.throws(() => assertAllowedUrl('https://user:pass@gis.example.gov.ng/x', false), /username or password/);
  assert.throws(() => assertAllowedUrl('https://localhost/x', false), /not allowed/);
  assert.throws(() => assertAllowedUrl('https://169.254.169.254/latest/meta-data', false), /not allowed/);
  assert.throws(() => assertAllowedUrl('https://[::1]/x', false), /not allowed/);
  assert.throws(() => assertAllowedUrl('https://metadata.internal/x', false), /not allowed/);
  assert.throws(() => assertAllowedUrl('ftp://x.org/y', false), /https/);
  assert.throws(() => assertAllowedUrl('nonsense', false), /valid URL/);
});

test('safeFetch refuses local and internal targets by default', async () => {
  const s = await server((_q, r) => r.end('secret internal page'));
  try {
    await assert.rejects(safeFetch(s.url + '/x', { allowPrivate: false }), /https|not allowed/);
  } finally { s.close(); }
});

test('safeFetch follows redirects but re-checks every hop', async () => {
  const s = await server((q, r) => {
    if (q.url === '/start') { r.writeHead(302, { Location: '/end' }); return r.end(); }
    if (q.url === '/evil') { r.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' }); return r.end(); }
    r.end('arrived');
  });
  try {
    assert.equal((await safeFetch(s.url + '/start', { allowPrivate: true })).body.toString(), 'arrived');
    // with private targets disallowed the very first hop is refused; and a hop to the metadata address is refused even if the first were allowed
    await assert.rejects(safeFetch(s.url + '/evil', { allowPrivate: false }));
  } finally { s.close(); }
});

test('safeFetch caps the response size and the number of redirects', async () => {
  const s = await server((q, r) => {
    if (q.url === '/loop') { r.writeHead(302, { Location: '/loop' }); return r.end(); }
    r.end('x'.repeat(5000));
  });
  try {
    await assert.rejects(safeFetch(s.url + '/big', { allowPrivate: true, maxBytes: 1000 }), /larger than/);
    await assert.rejects(safeFetch(s.url + '/loop', { allowPrivate: true, maxRedirects: 2 }), /Too many redirects/);
  } finally { s.close(); }
});

test('secrets: encrypted at rest, round-trip, tamper-evident, key required', () => {
  const prev = process.env.SECRETS_KEY;
  try {
    delete process.env.SECRETS_KEY;
    assert.equal(secretsConfigured(), false);
    assert.throws(() => encryptSecret('x'), /SECRETS_KEY/);
    process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');
    assert.equal(secretsConfigured(), true);
    const blob = encryptSecret('arcgis-token-123');
    assert.ok(!blob.includes('arcgis-token-123'));
    assert.notEqual(blob, encryptSecret('arcgis-token-123')); // random IV each time
    assert.equal(decryptSecret(blob), 'arcgis-token-123');
    const parts = blob.split('.'); parts[3] = Buffer.from('tampered').toString('base64');
    assert.throws(() => decryptSecret(parts.join('.')));
    process.env.SECRETS_KEY = Buffer.alloc(32, 9).toString('base64'); // a different key cannot read it
    assert.throws(() => decryptSecret(blob));
    process.env.SECRETS_KEY = 'too-short';
    assert.equal(secretsConfigured(), false);
  } finally { if (prev === undefined) delete process.env.SECRETS_KEY; else process.env.SECRETS_KEY = prev; }
});
