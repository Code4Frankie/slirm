import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clean, emptyMapping, missingRequired } from '../js/mapping.js';

test('emptyMapping returns a fresh object every time', () => {
  const a = emptyMapping(); a.fields.file_no = 'X';
  assert.deepEqual(emptyMapping().fields, {});
});
test('clean drops blank choices before sending', () => {
  const m = { ...emptyMapping(), fields: { file_no: 'PLOT', owner_name: undefined, phone: '' }, defaultLga: '', lgaAliases: { a: 'Makurdi', b: '' } };
  const c = clean(m);
  assert.deepEqual(c.fields, { file_no: 'PLOT' });
  assert.equal(c.defaultLga, undefined);
  assert.deepEqual(c.lgaAliases, { a: 'Makurdi' });
});
test('required fields: a default LGA or land use counts as mapped', () => {
  const m = emptyMapping();
  assert.deepEqual(missingRequired(m).map((f) => f.key), ['file_no', 'lga', 'land_use']);
  m.fields.file_no = 'PLOT'; m.defaultLga = 'Makurdi'; m.defaultLandUse = 'RESIDENTIAL';
  assert.deepEqual(missingRequired(m), []);
});
