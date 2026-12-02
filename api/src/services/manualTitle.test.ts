import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lgaKey, prepareSingleTitle, PrepareContext } from './titleImport.service';

const LGA = { makurdi: '66f0000000000000000000a1', lafia: '66f0000000000000000000a2' };
const ctx = (over: Partial<PrepareContext> = {}): PrepareContext => ({
  lgaByKey: new Map([[lgaKey('Makurdi'), LGA.makurdi], [lgaKey('Lafia'), LGA.lafia]]),
  allowedLandUses: ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL'],
  rentRates: [{ landUse: 'RESIDENTIAL', ratePerSqmKobo: 4_000, minimumKobo: 500_000 }],
  source: 'MANUAL', ...over,
});
const input = (over = {}) => ({ fileNo: 'BN/MK/0012/2004', ownerName: 'Ada Obi', phone: '8031234567', lgaId: LGA.makurdi, landUse: 'RESIDENTIAL', ...over });
const ok = (r: ReturnType<typeof prepareSingleTitle>) => { assert.ok('title' in r, 'error' in r ? r.error : ''); return r.title; };
const err = (r: ReturnType<typeof prepareSingleTitle>) => { assert.ok('error' in r, 'expected an error'); return r.error; };

test('a typed rent is kept, marked MANUAL, and the title is billable', () => {
  const t = ok(prepareSingleTitle(input({ annualRentNaira: 45_000, plotSizeSqm: 600 }), ctx()));
  assert.equal(t.annualRentKobo, 4_500_000);
  assert.equal(t.rentSource, 'MANUAL');
  assert.equal(t.status, 'ACTIVE');
  assert.equal(t.lgaId, LGA.makurdi);
  assert.equal(t.phone, '08031234567');
  assert.deepEqual(t.reviewFlags, []);
});

test('no rent typed: it is calculated from the rate card', () => {
  const t = ok(prepareSingleTitle(input({ plotSizeSqm: 600 }), ctx()));
  assert.equal(t.annualRentKobo, 2_400_000); // 600 m2 x 4,000 kobo, above the 500,000 minimum
  assert.equal(t.rentSource, 'CALCULATED');
  assert.equal(t.status, 'ACTIVE');
});

test('no rent and nothing to calculate it from: saved but held for review, not billed', () => {
  const t = ok(prepareSingleTitle(input(), ctx()));
  assert.equal(t.status, 'NEEDS_REVIEW');
  assert.equal(t.annualRentKobo, 0);
  assert.ok(t.reviewFlags.includes('NO_RENT'));
});

test('a missing owner is flagged, not rejected', () => {
  const t = ok(prepareSingleTitle(input({ ownerName: '', annualRentNaira: 45_000 }), ctx()));
  assert.ok(t.reviewFlags.includes('MISSING_OWNER'));
  assert.equal(t.status, 'ACTIVE');
});

test('the file number is tidied and keyed like an imported one', () => {
  const t = ok(prepareSingleTitle(input({ fileNo: '  bn/mk/0012/2004 ', annualRentNaira: 1000 }), ctx()));
  assert.equal(t.fileNoKey, 'BNMK00122004');
});

test('rejects what cannot be saved, with a message a person can act on', () => {
  assert.match(err(prepareSingleTitle(input({ lgaId: '66f0000000000000000000ff' }), ctx())), /Choose an LGA/);
  assert.match(err(prepareSingleTitle(input({ landUse: 'SPACEPORT' }), ctx())), /land use/i);
  assert.match(err(prepareSingleTitle(input({ fileNo: 'A' }), ctx())), /file number/i);
  assert.match(err(prepareSingleTitle(input({ phone: '12345' }), ctx())), /phone/i);
});

test('an officer can only add titles in their own LGA', () => {
  assert.match(err(prepareSingleTitle(input({ lgaId: LGA.lafia }), ctx({ restrictLgaId: LGA.makurdi }))), /own LGA/);
  ok(prepareSingleTitle(input({ annualRentNaira: 1000 }), ctx({ restrictLgaId: LGA.makurdi })));
});

test('land use is matched the same forgiving way as in an import', () => {
  assert.equal(ok(prepareSingleTitle(input({ landUse: 'residential', annualRentNaira: 1000 }), ctx())).landUse, 'RESIDENTIAL');
});
