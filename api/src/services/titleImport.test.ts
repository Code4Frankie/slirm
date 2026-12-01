import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { mappingSchema, suggestMapping } from './importMapping';
import { readSource } from './importReader';
import { lgaKey, normalizePhone, parseArea, parseNairaToKobo, prepareTitles, PrepareContext } from './titleImport.service';

const sample = (n: string) => fs.readFileSync(new URL(`../../samples/${n}`, import.meta.url));
const RATES = [
  { landUse: 'RESIDENTIAL', ratePerSqmKobo: 4_000, minimumKobo: 500_000 },
  { landUse: 'COMMERCIAL', ratePerSqmKobo: 12_000, minimumKobo: 3_000_000 },
  { landUse: 'INDUSTRIAL', ratePerSqmKobo: 20_000, minimumKobo: 10_000_000 },
  { landUse: 'AGRICULTURAL', ratePerSqmKobo: 1_000, minimumKobo: 500_000 },
];
const ctx = (over: Partial<PrepareContext> = {}): PrepareContext => ({
  lgaByKey: new Map([[lgaKey('Makurdi'), 'lga1'], [lgaKey('Lafia'), 'lga2']]),
  allowedLandUses: ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'AGRICULTURAL', 'INSTITUTIONAL'],
  rentRates: RATES, source: 'UPLOAD', ...over,
});
const map = (m: object) => mappingSchema.parse(m);
const csv = (s: string) => readSource(Buffer.from(s), 'x.csv');

test('value parsing', () => {
  assert.equal(parseNairaToKobo('₦150,000'), 15_000_000);
  assert.equal(parseNairaToKobo('0'), null);
  assert.equal(normalizePhone('8031234567'), '08031234567');
  assert.equal(normalizePhone('+234 803 123 4567'), '08031234567');
  assert.equal(parseArea('620 sqm', 'SQM'), 620);
  assert.equal(parseArea('0.05', 'HECTARES'), 500);
  assert.equal(lgaKey('Makurdi Local Government Area'), lgaKey('MAKURDI'));
  assert.equal(lgaKey('Katsina-Ala'), lgaKey('Katsina Ala'));
});

test('readers: GeoJSON, WGS84 shapefile and UTM shapefile give the same 6 parcels', async () => {
  for (const [file] of [['gis-parcels.geojson'], ['gis-parcels-wgs84.zip'], ['gis-parcels-utm32n.zip']]) {
    const t = await readSource(sample(file), file);
    assert.equal(t.rows.length, 6, file);
    assert.ok(t.hasGeometry, file);
    assert.ok(Math.abs(t.rows[0].geo!.lat - 7.7324) < 0.001 && Math.abs(t.rows[0].geo!.lng - 8.5393) < 0.001, `${file} centre`);
    assert.ok(t.rows[0].geo!.areaSqm > 700 && t.rows[0].geo!.areaSqm < 760, `${file} area ${t.rows[0].geo!.areaSqm}`);
    assert.ok(t.headers.includes('PLOT_NO'));
  }
});

test('mapping is suggested from typical GIS column names', async () => {
  const t = await readSource(sample('gis-parcels.geojson'), 'p.geojson');
  assert.deepEqual(suggestMapping(t.headers), {
    file_no: 'PLOT_NO', gis_id: 'OBJECTID', owner_name: 'OWNER', lga: 'LGA_NAME',
    land_use: 'LANDUSE', plot_size: 'AREA_SQM', title_status: 'STATUS',
  });
});

test('GIS parcels with NO rent field: rent is calculated, area measured from the shape when missing', async () => {
  const t = await readSource(sample('gis-parcels.geojson'), 'p.geojson');
  const r = prepareTitles(t.rows, map({ fields: suggestMapping(t.headers) }), ctx({ source: 'GIS' }));
  const by = Object.fromEntries(r.valid.map((v) => [v.rowNumber, v]));
  assert.equal(by[1].annualRentKobo, 2_480_000); // 620 sqm x N40
  assert.equal(by[1].rentSource, 'CALCULATED');
  assert.equal(by[1].fileNo, 'BN/MK/0012/2004');
  assert.ok(by[2].plotSizeSqm! > 700, 'area measured from geometry');
  assert.ok(by[2].annualRentKobo > 7_000_000 && by[2].annualRentKobo < 10_000_000);
  assert.equal(by[3].landUse, 'INDUSTRIAL'); // "Indust."
  assert.deepEqual(by[3].reviewFlags, ['MISSING_OWNER']);
  assert.equal(by[4].landUse, 'AGRICULTURAL'); // "Farm land"
  assert.equal(by[4].status, 'REVOKED');
  assert.ok(by[1].location && Math.abs(by[1].location.lat - 7.73) < 0.01);
  // row 6 ("Mixed use") cannot be placed, and the report says exactly which value to alias
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /unrecognised land use "Mixed use"/);
  assert.deepEqual(r.unmapped.landUse, [{ value: 'Mixed use', rows: 1 }]);
  assert.equal(r.rentSources.CALCULATED, 5);
});

test('aliases resolve unrecognised values on a second run', async () => {
  const t = await readSource(sample('gis-parcels.geojson'), 'p.geojson');
  const r = prepareTitles(t.rows, map({ fields: suggestMapping(t.headers), landUseAliases: { 'mixed use': 'COMMERCIAL' } }), ctx());
  assert.equal(r.errors.length, 0);
  assert.equal(r.valid.find((v) => v.rowNumber === 6)!.landUse, 'COMMERCIAL');
});

test('no rent field and no rate card: titles are imported but held back for review, not billed', async () => {
  const t = await csv('file_no,lga,land_use,plot_size\nBN100,Makurdi,Residential,500\nBN101,Makurdi,Residential,\n');
  const r = prepareTitles(t.rows, map({ fields: suggestMapping(t.headers) }), ctx({ rentRates: [] }));
  assert.equal(r.valid.length, 2);
  assert.ok(r.valid.every((v) => v.status === 'NEEDS_REVIEW' && v.annualRentKobo === 0));
  assert.deepEqual(r.valid[0].reviewFlags.filter((f) => f !== 'MISSING_OWNER'), ['NO_RATE', 'NO_RENT']);
  assert.equal(r.needsReview, 2);
  assert.equal(r.expectedAnnualRevenueKobo, 0);
  const r2 = prepareTitles(t.rows, map({ fields: suggestMapping(t.headers) }), ctx());
  assert.deepEqual(r2.valid[1].reviewFlags.filter((f) => f !== 'MISSING_OWNER'), ['NO_AREA', 'NO_RENT']); // rate exists but no area: never guess
});

test('rent modes: file value wins by default, can be ignored or required', async () => {
  const t = await csv('file_no,lga,land_use,plot_size,rent\nBN200,Makurdi,Residential,600,"N30,000"\n');
  const fields = suggestMapping(t.headers);
  const dflt = prepareTitles(t.rows, map({ fields }), ctx()).valid[0];
  assert.equal(dflt.annualRentKobo, 3_000_000); assert.equal(dflt.rentSource, 'FILE');
  const calc = prepareTitles(t.rows, map({ fields, rentMode: 'CALCULATED_ONLY' }), ctx()).valid[0];
  assert.equal(calc.annualRentKobo, 2_400_000); assert.equal(calc.rentSource, 'CALCULATED');
  const fileOnly = prepareTitles(csvRows('file_no,lga,land_use,plot_size\nBN201,Makurdi,Residential,600\n'), map({ fields: { file_no: 'file_no', lga: 'lga', land_use: 'land_use', plot_size: 'plot_size' }, rentMode: 'FILE_ONLY' }), ctx());
  assert.equal(fileOnly.valid[0].status, 'NEEDS_REVIEW');
});
function csvRows(s: string) {
  const [h, ...l] = s.trim().split('\n'); const cols = h.split(',');
  return l.map((line, i) => ({ rowNumber: i + 2, data: Object.fromEntries(line.split(',').map((v, j) => [cols[j], v])) }));
}

test('messy values are flagged, not fatal: bad phone, bad rent, hectares, kobo', async () => {
  const t = await csv('ref,lga,use,area_ha,phone,rent\nBN300,Makurdi LGA,residential,0.05,12345,abc\n');
  const r = prepareTitles(t.rows, map({ fields: { file_no: 'ref', lga: 'lga', land_use: 'use', plot_size: 'area_ha', phone: 'phone', annual_rent: 'rent' }, plotSizeUnit: 'HECTARES' }), ctx());
  const v = r.valid[0];
  assert.equal(v.plotSizeSqm, 500);
  assert.deepEqual(v.reviewFlags.sort(), ['BAD_PHONE', 'BAD_RENT', 'MISSING_OWNER'].sort());
  assert.equal(v.annualRentKobo, 2_000_000); // BAD_RENT falls back to the rate card: 500 sqm x N40
  const k = prepareTitles(csvRows('f,l,u,r\nBN301,Makurdi,Residential,1500000\n'), map({ fields: { file_no: 'f', lga: 'l', land_use: 'u', annual_rent: 'r' }, rentUnit: 'KOBO' }), ctx());
  assert.equal(k.valid[0].annualRentKobo, 1_500_000);
});

test('LGA alias, default LGA and officer restriction', async () => {
  const rows = csvRows('f,l,u\nBN400,North Bank,RESIDENTIAL\nBN401,Lafia,RESIDENTIAL\n');
  const fields = { file_no: 'f', lga: 'l', land_use: 'u' };
  const r = prepareTitles(rows, map({ fields, lgaAliases: { 'north bank': 'Makurdi' } }), ctx());
  assert.equal(r.valid.length, 2);
  assert.equal(r.valid[0].lgaId, 'lga1');
  const off = prepareTitles(rows, map({ fields, lgaAliases: { 'north bank': 'Makurdi' } }), ctx({ restrictLgaId: 'lga1' }));
  assert.equal(off.valid.length, 1); assert.match(off.errors[0].message, /own LGA/);
  const def = prepareTitles(csvRows('f,u\nBN500,RESIDENTIAL\n'), map({ fields: { file_no: 'f', land_use: 'u' }, defaultLga: 'Lafia' }), ctx());
  assert.equal(def.valid[0].lgaId, 'lga2');
});

test('file numbers: formatting differences are the same title, duplicates are caught', async () => {
  const rows = csvRows('f,l,u\nBN/MK/0012/2004,Makurdi,RESIDENTIAL\nbn mk 0012 2004,Makurdi,RESIDENTIAL\nB1,Makurdi,RESIDENTIAL\n');
  const r = prepareTitles(rows, map({ fields: { file_no: 'f', lga: 'l', land_use: 'u' } }), ctx());
  assert.equal(r.valid.length, 1);
  assert.equal(r.valid[0].fileNoKey, 'BNMK00122004');
  assert.match(r.errors[0].message, /duplicate file number.*row 2/);
  assert.match(r.errors[1].message, /3-60 characters/);
});

test('XLSX with odd headers and a numeric phone still reads', async () => {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('T');
  ws.addRow(['File No', 'Owner', 'Phone Number', 'LGA Name', 'Land Use', 'Area', 'Annual Rent']);
  ws.addRow(['bn3001', 'Aisha Yusuf', 8031234567, 'Lafia', 'Residential', 500, 30000]);
  const t = await readSource(Buffer.from(await wb.xlsx.writeBuffer()), 'x.xlsx');
  const r = prepareTitles(t.rows, map({ fields: suggestMapping(t.headers) }), ctx());
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  assert.equal(r.valid[0].phone, '08031234567');
  assert.equal(r.valid[0].annualRentKobo, 3_000_000);
});

test('bad inputs give clear errors', async () => {
  await assert.rejects(readSource(Buffer.from('x'), 'a.xls'), /Unsupported file type/);
  await assert.rejects(readSource(Buffer.from('not json'), 'a.geojson'), /not valid JSON/);
  const projected = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { a: 1 }, geometry: { type: 'Polygon', coordinates: [[[500000, 800000], [500010, 800000], [500010, 800010], [500000, 800000]]] } }] };
  await assert.rejects(readSource(Buffer.from(JSON.stringify(projected)), 'a.geojson'), /No usable geometry/);
  await assert.rejects(readSource(Buffer.from('not a zip'), 'a.zip'), /Could not read the shapefile/);
});
