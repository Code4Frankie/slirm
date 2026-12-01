import { test } from 'node:test';
import assert from 'node:assert/strict';
import { naira, nairaCompact, percent, sentence } from '../js/format.js';

test('formats kobo as naira', () => {
  assert.equal(naira(4_510_000), '₦45,100');
  assert.equal(naira(4_510_050, { decimals: true }), '₦45,100.50');
  assert.equal(naira(null), '₦0');
});
test('compacts big amounts', () => {
  assert.equal(nairaCompact(9_840_000_000), '₦98.4M');
  assert.equal(nairaCompact(612_000_000), '₦6.1M');
  assert.equal(nairaCompact(50_000), '₦500');
  assert.equal(nairaCompact(500_000), '₦5.0K');
});
test('percent handles an empty denominator', () => {
  assert.equal(percent(62, 100), 62);
  assert.equal(percent(5, 0), 0);
});
test('sentence turns API enums into words', () => {
  assert.equal(sentence('NEEDS_REVIEW'), 'Needs review');
  assert.equal(sentence('SUCCESS'), 'Success');
  assert.equal(sentence(''), '');
});
