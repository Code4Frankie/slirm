// A stand-in for the SLIRMS API with fixed demo data. Used by the browser test, and handy for working on the website without MongoDB:
//   node test/mock-api.mjs   (listens on :4000, the address `npm run dev` proxies /api to)
// Sign in with super@slirms.test, admin.bn@slirms.test or officer.bn@slirms.test (any password), or new@slirms.test (temporary password).
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const STATES = [
  { id: 's-bn', code: 'BN', name: 'Benue', zone: 'North Central', isActive: true }, { id: 's-ns', code: 'NS', name: 'Nasarawa', zone: 'North Central', isActive: true },
  { id: 's-ab', code: 'AB', name: 'Abia', zone: 'South East', isActive: false },
];
const LGAS = [{ id: 'l-mk', name: 'Makurdi' }, { id: 'l-gm', name: 'Gboko' }];
const USERS = {
  'super@slirms.test': { id: 'u1', name: 'Platform Admin', email: 'super@slirms.test', role: 'SUPER_ADMIN', state: null },
  'admin.bn@slirms.test': { id: 'u2', name: 'Benue Admin', email: 'admin.bn@slirms.test', role: 'STATE_ADMIN', state: STATES[0] },
  'officer.bn@slirms.test': { id: 'u3', name: 'Makurdi Officer', email: 'officer.bn@slirms.test', role: 'OFFICER', lgaId: 'l-mk', state: STATES[0] },
  'new@slirms.test': { id: 'u4', name: 'New Starter', email: 'new@slirms.test', role: 'OFFICER', lgaId: 'l-mk', state: STATES[0], mustChangePassword: true },
};
const titles = Array.from({ length: 31 }, (_, i) => ({ id: `t${i}`, fileNo: `BN/MK/${String(i + 1).padStart(4, '0')}/2004`, ownerName: i === 3 ? '' : `Owner ${i + 1}`, phone: i % 2 ? '08031234567' : null, lga: 'Makurdi', landUse: 'RESIDENTIAL', plotSizeSqm: 600, annualRentKobo: i === 3 ? 0 : 4_510_000, rentSource: i % 3 ? 'FILE' : 'CALCULATED', status: i === 3 ? 'NEEDS_REVIEW' : 'ACTIVE', reviewFlags: i === 3 ? ['NO_RENT', 'MISSING_OWNER'] : [], source: 'UPLOAD' }));
const sources = [{ id: 'g1', name: 'Benue parcels', type: 'ARCGIS', url: 'https://gis.example.org/arcgis/rest/services/Parcels/FeatureServer/0', options: {}, mapping: { fields: { file_no: 'PLOT_NO', lga: 'LGA', land_use: 'LANDUSE' }, lgaAliases: {}, landUseAliases: {}, rentMode: 'FILE_ELSE_CALCULATED', rentUnit: 'NAIRA', plotSizeUnit: 'SQM' }, auth: { type: 'NONE', headerName: null, username: null, hasSecret: false }, enabled: true, schedule: 'NIGHTLY', flagMissing: true, running: false, lastRunAt: '2026-11-27T01:00:00Z', lastStatus: 'SUCCESS' }];
const counts = { fetched: 120, valid: 118, rejected: 2, created: 5, updated: 7, unchanged: 106, missing: 1, flaggedMissing: 1, needsReview: 3, billsCreated: 5 };
const runs = [{ id: 'r1', sourceId: 'g1', trigger: 'SCHEDULED', dryRun: false, status: 'SUCCESS', startedAt: '2026-11-27T01:00:00Z', finishedAt: '2026-11-27T01:01:00Z', counts, guard: null, error: null }];
let users = [{ id: 'u2', name: 'Benue Admin', email: 'admin.bn@slirms.test', role: 'STATE_ADMIN', isActive: true, lga: null, mustChangePassword: false, lastLoginAt: '2026-11-27T08:00:00Z' }, { id: 'u3', name: 'Makurdi Officer', email: 'officer.bn@slirms.test', role: 'OFFICER', isActive: true, lga: 'Makurdi', mustChangePassword: true, lastLoginAt: null }];
let statusPolls = 0;
const report = (dry) => ({ dryRun: dry, format: 'csv', totalRows: 3, validRows: 2, rejectedRows: 1, inserted: dry ? 0 : 2, updated: 0, skippedExisting: 0, needsReview: 1, rentSources: { FILE: 1, CALCULATED: 1, NONE: 1 }, flags: {}, expectedAnnualRevenueKobo: 9_020_000, unmapped: { lga: [{ value: 'North Bank', rows: 1 }], landUse: [] }, preview: [{ row: 1, fileNo: 'BN/MK/9001/2020', owner: 'A', landUse: 'RESIDENTIAL', plotSizeUnit: 'x', plotSizeSqm: 600, annualRentKobo: 4_510_000, rentSource: 'FILE', status: 'ACTIVE', flags: [] }, { row: 2, fileNo: 'BN/MK/9002/2020', owner: 'B', landUse: 'COMMERCIAL', annualRentKobo: 0, status: 'NEEDS_REVIEW', flags: ['NO_RENT'] }], errors: [{ row: 3, fileNo: 'X', message: 'Unknown LGA "North Bank"' }], errorsTruncated: false });

export function handle(method, path, q, body, auth) {
  const ok = (b = {}, s = 200) => [s, b];
  const err = (s, m, extra = {}) => [s, { error: m, ...extra }];
  const staff = () => auth === 'Bearer mock-token';
  const seg = path.replace(/^\/api\/v1/, '').split('/').filter(Boolean);
  const k = `${method} /${seg.join('/')}`;

  if (k === 'GET /reference/states') return ok([...STATES].sort((a, b) => a.name.localeCompare(b.name)));
  if (/^GET \/reference\/states\/[A-Z]+\/lgas$/.test(k)) return ok(LGAS);
  if (k === 'GET /titles/search') return /BN\/MK\/0012/i.test(q.file_no ?? '') || /BNMK0012/i.test(q.file_no ?? '') ? ok({ fileNo: 'BN/MK/0012/2004', ownerName: 'A*** O***', lga: 'Makurdi', landUse: 'RESIDENTIAL' }) : err(404, 'Title not found');
  if (/^GET \/bills\//.test(k)) return ok({ fileNo: 'BN/MK/0012/2004', bills: [
    { id: 'b1', year: 2026, dueDate: '2026-03-31T22:59:59Z', baseKobo: 4_510_000, penaltyKobo: 902_000, totalKobo: 5_412_000, feeKobo: 50_000, payableKobo: 5_462_000, status: 'OVERDUE' },
    { id: 'b0', year: 2025, dueDate: '2025-03-31T22:59:59Z', baseKobo: 4_510_000, penaltyKobo: 0, totalKobo: 4_510_000, feeKobo: 0, payableKobo: 0, status: 'PAID' }] });
  if (k === 'POST /payments/initialize') return ok({ authorizationUrl: '/payment/callback?reference=REF-123' });
  if (/^GET \/payments\/status\//.test(k)) { statusPolls++; return statusPolls < 2 ? ok({ status: 'PENDING', amountKobo: 5_462_000, receiptNo: null, pdfPath: null }) : ok({ status: 'SUCCESS', amountKobo: 5_462_000, receiptNo: 'SLR-BN-2026-A1B2C3D4', pdfPath: '/api/v1/receipts/SLR-BN-2026-A1B2C3D4/pdf' }); }
  if (/^GET \/receipts\/verify\//.test(k)) return seg[2] === 'SLR-BN-2026-A1B2C3D4' ? ok({ valid: true, receiptNo: seg[2], issuedAt: '2026-11-20T10:00:00Z', state: 'Benue', fileNo: 'BN/MK/0012/2004', year: 2026, amountKobo: 5_412_000, pdfPath: `/api/v1/receipts/${seg[2]}/pdf` }) : err(404, 'Receipt not found');

  if (k === 'POST /auth/login') { const u = USERS[String(body?.email).toLowerCase()]; return u ? ok({ token: 'mock-token', user: { id: u.id, name: u.name, email: u.email, role: u.role, lgaId: u.lgaId ?? null, mustChangePassword: !!u.mustChangePassword } }) : err(401, 'Invalid credentials'); }
  if (!staff()) return err(401, 'Unauthenticated');
  const email = Object.values(USERS).find((u) => u.id === (globalThis.__who ?? 'u1'))?.email;
  if (k === 'GET /auth/me') { const u = USERS[email]; return ok({ user: { id: u.id, name: u.name, email: u.email, role: u.role, lgaId: u.lgaId ?? null, mustChangePassword: !!u.mustChangePassword }, state: u.state ? { id: u.state.id, code: u.state.code, name: u.state.name } : null }); }
  if (k === 'POST /auth/change-password') return body.newPassword === 'River-stone-482' ? ok({ token: 'mock-token' }) : err(400, 'That password is too common.');

  if (k === 'GET /dashboard/igr-summary') return ok({ year: +q.year, totals: { billCount: 150, paidCount: 93, expectedKobo: 9_840_000_000, collectedKobo: 6_120_000_000 }, overdue: { count: 41, baseKobo: 1_200_000_000 },
    byLga: [{ lgaId: 'l-mk', lga: 'Makurdi', billCount: 90, paidCount: 60, expectedKobo: 5_000_000_000, collectedKobo: 3_900_000_000 }, { lgaId: 'l-gm', lga: 'Gboko', billCount: 60, paidCount: 33, expectedKobo: 4_840_000_000, collectedKobo: 2_220_000_000 }],
    monthly: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, collectedKobo: [0, 120, 900, 1500, 800, 300, 200, 150, 100, 90, 80, 0][i] * 100_000_00, payments: i })), liveFeed: [{ _id: 'p1', reference: 'R1', amountPaidKobo: 5_462_000, paidAt: '2026-11-27T09:00:00Z' }] });
  if (k === 'GET /dashboard/defaulters') return ok({ total: 1, limit: 25, items: [{ billId: 'b1', fileNo: 'BN/MK/0012/2004', ownerName: 'Ada Obi', phone: null, lga: 'Makurdi', year: 2026, dueDate: '2026-03-31T22:59:59Z', baseKobo: 4_510_000, penaltyKobo: 902_000, totalKobo: 5_412_000 }] });
  if (k === 'GET /titles') { const page = +(q.page ?? 1), limit = +(q.limit ?? 25); const f = titles.filter((t) => (!q.status || t.status === q.status) && (!q.q || (t.fileNo + t.ownerName).toLowerCase().includes(q.q.toLowerCase()))); return ok({ total: f.length, limit, items: f.slice((page - 1) * limit, page * limit) }); }
  if (k === 'POST /titles') {
    globalThis.__lastTitle = body;
    if (/0001/.test(body.fileNo)) return err(409, `A title with file number ${body.fileNo} already exists in this state.`);
    const rent = body.annualRentNaira ? body.annualRentNaira * 100 : body.plotSizeSqm ? Math.max(500_000, body.plotSizeSqm * 4_000) : 0;
    titles.unshift({ id: 'tnew' + titles.length, fileNo: body.fileNo, ownerName: body.ownerName, phone: body.phone || null, lga: 'Makurdi', landUse: body.landUse, plotSizeSqm: body.plotSizeSqm ?? null, annualRentKobo: rent, rentSource: 'MANUAL', status: rent ? 'ACTIVE' : 'NEEDS_REVIEW', reviewFlags: rent ? [] : ['NO_RENT'], source: 'MANUAL' });
    return ok({ id: 'tnew', fileNo: body.fileNo, ownerName: body.ownerName, phone: body.phone || null, lga: 'Makurdi', landUse: body.landUse, plotSizeSqm: body.plotSizeSqm ?? null, annualRentKobo: rent,
      rentSource: body.annualRentNaira ? 'MANUAL' : rent ? 'CALCULATED' : null, status: rent ? 'ACTIVE' : 'NEEDS_REVIEW', reviewFlags: rent ? [] : ['NO_RENT', 'NO_AREA'], billCreated: !!rent }, 201);
  }
  if (/^PATCH \/titles\//.test(k)) { globalThis.__lastPatch = body; return ok({ ok: true }); }
  if (k === 'POST /titles/import/inspect') return ok({ format: 'csv', rowCount: 3, headers: ['PLOT_NO', 'OWNER', 'LGA_NAME', 'LANDUSE'], hasGeometry: false, sample: [{ PLOT_NO: 'BN/MK/9001/2020', OWNER: 'A', LGA_NAME: 'Makurdi', LANDUSE: 'Residential' }], suggestedMapping: { fields: { file_no: 'PLOT_NO', owner_name: 'OWNER', lga: 'LGA_NAME', land_use: 'LANDUSE' } }, stateLgas: ['Makurdi', 'Gboko'], stateLandUses: ['RESIDENTIAL', 'COMMERCIAL'], rentRatesConfigured: 0, savedMappings: [] });
  if (k === 'GET /titles/import-mappings') return ok([{ name: 'Benue GIS export', config: { fields: { file_no: 'PLOT_NO', lga: 'LGA_NAME', land_use: 'LANDUSE' } } }]);
  if (k === 'POST /titles/bulk-upload') return ok(report(q.dry_run === 'true'));
  if (k === 'GET /payments') return ok({ total: 2, limit: 25, items: [{ id: 'p1', reference: 'SLR-REF-0001-ABCDEFGHIJKLMNOP', status: 'SUCCESS', amountPaidKobo: 5_462_000, penaltyKobo: 902_000, convenienceFeeKobo: 50_000, paidAt: '2026-11-27T09:00:00Z', createdAt: '2026-11-27T08:59:00Z', fileNo: 'BN/MK/0012/2004', lga: 'Makurdi', year: 2026 }, { id: 'p2', reference: 'R2', status: 'MISMATCH', amountPaidKobo: 100, penaltyKobo: 0, convenienceFeeKobo: 0, paidAt: null, createdAt: '2026-11-26T08:59:00Z', fileNo: 'BN/MK/0013/2004', lga: 'Makurdi', year: 2026 }] });
  if (k === 'GET /settings/state') return ok({ code: 'BN', name: 'Benue', displayName: 'Benue State', isActive: true, penaltyRatePercent: 10, dueMonth: 3, dueDay: 31, feeKind: 'FLAT', feeValue: 500, landUses: ['RESIDENTIAL', 'COMMERCIAL'] });
  if (k === 'PUT /settings/state') { globalThis.__lastState = body; return ok({ ok: true }); }
  if (k === 'GET /settings/payment') return ok({ paymentProvider: 'paystack', tsaBank: 'CBN', tsaBankCode: '058', tsaAccountMasked: '******7890', paystackSubaccountSet: false, available: { paystack: true, remita: false } });
  if (k === 'PUT /settings/payment') return ok({ ok: true });
  if (k === 'GET /settings/rent-rates') return ok([{ landUse: 'RESIDENTIAL', lgaId: null, ratePerSqmNaira: 50, minimumNaira: 20000 }]);
  if (k === 'PUT /settings/rent-rates') { globalThis.__lastRates = body; return ok({ ok: true }); }
  if (k === 'GET /billing/preview') return ok({ year: +q.year, billableTitles: 30, alreadyBilled: 20, toCreate: 10, needsReview: 1 });
  if (k === 'POST /billing/generate') return ok({ created: 10, notifying: !!body.notify });
  if (k === 'GET /users') return ok(users);
  if (k === 'POST /users') return ok({ id: 'u9', email: body.email, temporaryPassword: 'Temp-pass-8841' }, 201);
  if (/^PATCH \/users\//.test(k)) { users = users.map((u) => (u.id === seg[1] ? { ...u, isActive: body.isActive } : u)); return ok({ ok: true }); }
  if (/^POST \/users\/.*\/reset-password$/.test(k)) return ok({ temporaryPassword: 'Reset-pass-1177' });
  if (k === 'GET /gis/sources') return ok(sources);
  if (k === 'POST /gis/sources/test') return ok({ format: 'arcgis', rowCount: 5, headers: ['PLOT_NO', 'LGA', 'LANDUSE'], hasGeometry: true, sample: [{ PLOT_NO: 'X1', LGA: 'Makurdi', LANDUSE: 'Residential' }], suggestedMapping: { fields: { file_no: 'PLOT_NO', lga: 'LGA', land_use: 'LANDUSE' } }, stateLgas: ['Makurdi'], stateLandUses: ['RESIDENTIAL'], rentRatesConfigured: 1 });
  if (k === 'POST /gis/sources') { sources.push({ ...sources[0], id: 'g2', name: body.name, url: body.url }); return ok({ id: 'g2' }, 201); }
  if (k === 'GET /gis/runs') return ok(runs);
  if (/^GET \/gis\/runs\//.test(k)) return ok({ ...runs[0], changes: [{ fileNo: 'BN/MK/0001/2004', fields: ['annualRentKobo', 'landUse'], before: { annualRentKobo: 4_000_000, landUse: 'RESIDENTIAL' }, after: { annualRentKobo: 4_510_000, landUse: 'COMMERCIAL' } }], errors: [{ row: 7, fileNo: 'Z9', message: 'Unknown LGA' }] });
  if (/^POST \/gis\/sources\/.*\/sync$/.test(k)) { runs.unshift({ ...runs[0], id: `r${runs.length + 1}`, dryRun: q.dry_run === 'true', trigger: 'MANUAL' }); return ok({ runId: 'rX' }, 202); }
  return err(404, `Mock API has no ${k}`);
}

export const mockServer = createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString();
    let body = null; try { body = raw && !/multipart/.test(req.headers['content-type'] ?? '') ? JSON.parse(raw) : null; } catch { /* not json */ }
    if (u.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":true}'); }
    if (req.method === 'POST' && u.pathname.endsWith('/auth/login')) globalThis.__who = (Object.values(USERS).find((x) => x.email === String(body?.email).toLowerCase()) ?? {}).id;
    const [status, out] = handle(req.method, u.pathname, Object.fromEntries(u.searchParams), body, req.headers.authorization);
    res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(out));
  });
});
if (process.argv[1] === fileURLToPath(import.meta.url)) mockServer.listen(4000, () => console.log('Mock SLIRMS API on http://localhost:4000'));
