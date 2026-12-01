import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configSource } from '../build-config.mjs';
import { resolveFile, server } from '../dev-server.mjs';

test('config.js is generated from the API address, without a trailing slash', () => {
  assert.match(configSource('https://api.example.org/'), /"API_URL":"https:\/\/api\.example\.org"/);
  assert.match(configSource(), /"API_URL":""/);
});
test('config.js output is valid JavaScript that sets the config', () => {
  const win = {}; new Function('window', configSource('https://x.test'))(win);
  assert.equal(win.SLIRMS_CONFIG.API_URL, 'https://x.test');
});
test('the dev server refuses path traversal and tooling files', () => {
  assert.equal(resolveFile('/../package.json'), null);
  assert.equal(resolveFile('/%2e%2e/api/.env'), null);
  assert.equal(resolveFile('/dev-server.mjs'), null);
  assert.equal(resolveFile('/.env.example'), null);
  assert.ok(resolveFile('/js/main.js'));
});
test('deep links get the app, a missing asset gets a 404', async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const deep = await fetch(`${base}/r/SLR-BN-2026-A1B2C3D4`);
    assert.equal(deep.status, 200);
    assert.match(await deep.text(), /data-app="slirms"/);
    assert.equal((await fetch(`${base}/js/missing.js`)).status, 404);
    assert.equal((await fetch(`${base}/package.json`)).status, 404);
    assert.equal((await fetch(`${base}/js/main.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
  } finally { server.close(); }
});
