import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanFileNo, fileNoKey } from './fileNo';
import { calculateRentKobo } from './rent';

const rates = [
  { landUse: 'RESIDENTIAL', ratePerSqmKobo: 4_000, minimumKobo: 500_000 },
  { landUse: 'RESIDENTIAL', lgaId: 'makurdi', ratePerSqmKobo: 8_000, minimumKobo: 500_000 },
];
test('rent = area x rate, never below the minimum', () => {
  assert.deepEqual(calculateRentKobo({ plotSizeSqm: 600, landUse: 'RESIDENTIAL', rates }), { kobo: 2_400_000 });
  assert.deepEqual(calculateRentKobo({ plotSizeSqm: 50, landUse: 'RESIDENTIAL', rates }), { kobo: 500_000 });
});
test('an LGA-specific rate beats the state-wide one', () => {
  assert.deepEqual(calculateRentKobo({ plotSizeSqm: 600, landUse: 'RESIDENTIAL', lgaId: 'makurdi', rates }), { kobo: 4_800_000 });
  assert.deepEqual(calculateRentKobo({ plotSizeSqm: 600, landUse: 'RESIDENTIAL', lgaId: 'other', rates }), { kobo: 2_400_000 });
});
test('missing rate or area is reported, never guessed', () => {
  assert.deepEqual(calculateRentKobo({ plotSizeSqm: 600, landUse: 'INDUSTRIAL', rates }), { reason: 'NO_RATE' });
  assert.deepEqual(calculateRentKobo({ landUse: 'RESIDENTIAL', rates }), { reason: 'NO_AREA' });
});
test('file number key ignores punctuation and case', () => {
  assert.equal(fileNoKey('BN/MK/0012/2004'), fileNoKey(' bn mk-0012_2004 '));
  assert.equal(cleanFileNo('  bn/mk/0012   2004 '), 'BN/MK/0012 2004');
});
