import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, match } from '../js/router.js';

const routes = [{ path: '/' }, { path: '/pay' }, { path: '/r/:receiptNo' }, { path: '/staff' }, { path: '/staff/titles' }];

test('matches exact paths and ignores a trailing slash', () => {
  assert.equal(match(routes, '/pay').route.path, '/pay');
  assert.equal(match(routes, '/pay/').route.path, '/pay');
  assert.equal(match(routes, '/').route.path, '/');
  assert.equal(match(routes, '/staff/titles').route.path, '/staff/titles');
});
test('captures and decodes parameters', () => {
  const hit = match(routes, '/r/SLR-BN-2026-A1B2C3D4');
  assert.deepEqual(hit.params, { receiptNo: 'SLR-BN-2026-A1B2C3D4' });
  assert.equal(match(routes, '/r/a%20b').params.receiptNo, 'a b');
});
test('does not match longer or unknown paths', () => {
  assert.equal(match(routes, '/pay/extra'), null);
  assert.equal(match(routes, '/nope'), null);
  assert.equal(match(routes, '/r'), null);
});
test('special characters in a path are literal', () => {
  assert.ok(compile('/a.b').regex.test('/a.b'));
  assert.ok(!compile('/a.b').regex.test('/axb'));
});
