import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CleanTitle } from '../titleImport.service';
import { ExistingTitle, guardReason, planSync } from './plan';

let row = 0;
const inc = (o: Partial<CleanTitle> = {}): CleanTitle => ({
  rowNumber: ++row, fileNo: 'BN/1', fileNoKey: 'BN1', gisId: 'g1', ownerName: 'Ada Obi', lgaId: 'lga1', landUse: 'RESIDENTIAL', plotSizeSqm: 600,
  annualRentKobo: 2_400_000, rentSource: 'CALCULATED', status: 'ACTIVE', reviewFlags: [], ...o,
});
const ex = (o: Partial<ExistingTitle> = {}): ExistingTitle => ({
  id: 'e1', fileNo: 'BN/1', fileNoKey: 'BN1', gisId: 'g1', source: 'GIS', ownerName: 'Ada Obi', lgaId: 'lga1', landUse: 'RESIDENTIAL', plotSizeSqm: 600,
  annualRentKobo: 2_400_000, rentSource: 'CALCULATED', status: 'ACTIVE', reviewFlags: [], ...o,
});

test('new, unchanged and changed titles are told apart', () => {
  const p = planSync(
    [inc(), inc({ fileNo: 'BN/2', fileNoKey: 'BN2', gisId: 'g2' }), inc({ fileNo: 'BN/3', fileNoKey: 'BN3', gisId: 'g3', landUse: 'COMMERCIAL' })],
    [ex(), ex({ id: 'e3', fileNo: 'BN/3', fileNoKey: 'BN3', gisId: 'g3' })],
  );
  assert.deepEqual([p.creates.length, p.unchanged, p.updates.map((u) => [u.id, u.fields])], [1, ['e1'], [['e3', ['landUse']]]]);
});

test('a renumbered file is followed by its GIS id, not duplicated', () => {
  const p = planSync([inc({ fileNo: 'BN/1/NEW', fileNoKey: 'BN1NEW' })], [ex()]);
  assert.equal(p.creates.length, 0);
  assert.deepEqual(p.updates[0].fields, ['fileNo']);
  assert.equal(p.updates[0].next.fileNoKey, 'BN1NEW');
});

test('a renumber onto a file number another title already holds is a conflict, not a corruption', () => {
  const p = planSync([inc({ fileNo: 'BN/2', fileNoKey: 'BN2' })], [ex(), ex({ id: 'e2', fileNo: 'BN/2', fileNoKey: 'BN2', gisId: 'g2' })]);
  assert.equal(p.updates.length, 0);
  assert.match(p.conflicts[0].message, /already used by another title/);
});

test('two GIS rows for one title: the second is a conflict', () => {
  const p = planSync([inc(), inc({ gisId: undefined })], [ex()]);
  assert.equal(p.conflicts.length, 1);
});

test('rent typed in by hand is never overwritten; rent from the GIS or rate card follows it', () => {
  const manual = planSync([inc({ annualRentKobo: 3_000_000 })], [ex({ rentSource: 'MANUAL', annualRentKobo: 5_000_000 })]);
  assert.equal(manual.unchanged.length, 1); // kept at 5,000,000, so nothing differs
  const calc = planSync([inc({ annualRentKobo: 3_000_000 })], [ex()]);
  assert.deepEqual(calc.updates[0].fields, ['annualRentKobo']);
});

test('an empty GIS field does not erase what we hold; a filled one replaces it', () => {
  const kept = planSync([inc({ ownerName: '', phone: undefined, reviewFlags: ['MISSING_OWNER'] })], [ex({ phone: '08031234567' })]);
  assert.equal(kept.unchanged.length, 1);
  const changed = planSync([inc({ ownerName: 'New Owner', phone: '08051112222' })], [ex({ phone: '08031234567' })]);
  assert.deepEqual(changed.updates[0].fields.sort(), ['ownerName', 'phone']);
});

test('title status follows the GIS: revoked is applied, and no rent keeps it out of billing', () => {
  assert.equal(planSync([inc({ status: 'REVOKED' })], [ex()]).updates[0].next.status, 'REVOKED');
  assert.equal(planSync([inc({ annualRentKobo: 0, rentSource: undefined, status: 'NEEDS_REVIEW', reviewFlags: ['NO_RENT'] })], [ex({ annualRentKobo: 0, rentSource: undefined, status: 'NEEDS_REVIEW', reviewFlags: ['NO_RENT'] })]).unchanged.length, 1);
  // a hand-set rent turns a "needs review" title billable even though the GIS has no rent
  const fixed = planSync([inc({ annualRentKobo: 0, rentSource: undefined, status: 'NEEDS_REVIEW', reviewFlags: ['NO_RENT'] })], [ex({ rentSource: 'MANUAL', annualRentKobo: 4_000_000, status: 'ACTIVE' })]);
  assert.equal(fixed.unchanged.length, 1);
});

test('only GIS-sourced titles can go missing; typed-in ones never do; reappearing clears the flag', () => {
  const p = planSync([inc()], [ex(), ex({ id: 'e2', fileNo: 'BN/2', fileNoKey: 'BN2', gisId: 'g2' }), ex({ id: 'e9', fileNo: 'X/9', fileNoKey: 'X9', gisId: undefined, source: 'MANUAL' })]);
  assert.deepEqual(p.missing.map((m) => m.id), ['e2']);
  const back = planSync([inc()], [ex({ reviewFlags: ['NOT_IN_GIS'] })]);
  assert.deepEqual(back.updates[0].fields, ['reviewFlags']);
  assert.deepEqual(back.updates[0].next.reviewFlags, []);
});

test('a title first created by upload and now matched by the GIS is adopted', () => {
  const p = planSync([inc({ gisId: 'g1' })], [ex({ source: 'UPLOAD', gisId: undefined })]);
  assert.equal(p.creates.length, 0);
  assert.deepEqual(p.updates[0].fields, ['gisId']);
});

test('safety guards: a wrong mapping or a half-empty feed does not get to change anything', () => {
  assert.match(guardReason({ fetched: 100, valid: 10, rejected: 90, gisTitles: 0, missing: 0, force: false }).abort!, /wrong column mapping/);
  assert.match(guardReason({ fetched: 5, valid: 0, rejected: 5, gisTitles: 0, missing: 0, force: false }).abort!, /rejected/);
  assert.equal(guardReason({ fetched: 100, valid: 80, rejected: 20, gisTitles: 80, missing: 0, force: false }).abort, null);
  assert.match(guardReason({ fetched: 10, valid: 10, rejected: 0, gisTitles: 1000, missing: 600, force: false }).skipMissing!, /partial or broken/);
  assert.equal(guardReason({ fetched: 10, valid: 10, rejected: 0, gisTitles: 1000, missing: 100, force: false }).skipMissing, null); // 10% is ordinary churn
  assert.equal(guardReason({ fetched: 10, valid: 10, rejected: 0, gisTitles: 100, missing: 40, force: false }).skipMissing, null); // under the floor of 50
  assert.match(guardReason({ fetched: 10, valid: 10, rejected: 0, gisTitles: 100, missing: 60, force: false }).skipMissing!, /partial or broken/);
  assert.equal(guardReason({ fetched: 10, valid: 10, rejected: 0, gisTitles: 10, missing: 5, force: false }).skipMissing, null); // small states: under 50 is never alarming
  const forced = guardReason({ fetched: 100, valid: 0, rejected: 100, gisTitles: 1000, missing: 1000, force: true });
  assert.deepEqual([forced.abort, forced.skipMissing], [null, null]);
});
