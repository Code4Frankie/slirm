import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { boot, enabled, seedBasics, YEAR } from './helpers';

const poly = (i: number) => { const x = 8.5 + (i % 40) * 0.0004, y = 7.7 + Math.floor(i / 40) * 0.0004; return { type: 'Polygon', coordinates: [[[x, y], [x + 0.0003, y], [x + 0.0003, y + 0.0002], [x, y + 0.0002], [x, y]]] }; };
const feat = (i: number, over: Record<string, unknown> = {}) => ({
  type: 'Feature', geometry: poly(i),
  properties: { PLOT_NO: `BN/G/${1000 + i}`, OBJECTID: i, OWNER: `Owner ${i}`, LANDUSE: 'Residential', AREA_SQM: 400 + i, STATUS: 'Granted', LGA_NAME: 'Makurdi', ...over },
});

describe('GIS sync against a real database and a mock ArcGIS server', { skip: !enabled }, () => {
  let app: any, mongoose: any, fx: any, M: Record<string, any>;
  let gis: http.Server, base = '';
  let data: any[] = [];
  let mode: 'ok' | '500' | 'arcgis-error' | 'slow' = 'ok';
  const seen: { url: string; auth?: string }[] = [];
  const api = '/api/v1';
  const A = (t: string) => ({ Authorization: `Bearer ${t}` });
  let admin: string, superT: string, officer: string, nsAdmin: string;
  let sourceId: string;
  const SECRET = 'gis-secret-token-98765';
  const q = (path: string) => `${api}/gis${path}${path.includes('?') ? '&' : '?'}state_id=${fx.bn._id}`; // super admin must name the state

  before(async () => {
    ({ app, mongoose } = await boot('slirms_it_gis'));
    fx = await seedBasics();
    M = {};
    for (const n of ['Bill', 'Title', 'AuditLog', 'GisSource', 'GisSyncRun']) M[n] = (await import(`../models/${n}`))[n];
    const login = async (email: string) => (await request(app).post(`${api}/auth/login`).send({ email, password: 'TestPass-482x' })).body.token as string;
    [admin, superT, officer, nsAdmin] = await Promise.all(['admin.bn@t.test', 'super@t.test', 'officer.bn@t.test', 'admin.ns@t.test'].map(login));

    gis = http.createServer(async (req, res) => {
      const u = new URL(req.url!, 'http://x');
      seen.push({ url: req.url!, auth: req.headers.authorization });
      if (mode === 'slow') await new Promise((r) => setTimeout(r, 400));
      res.setHeader('Content-Type', 'application/json');
      if (mode === '500') { res.statusCode = 500; return res.end('server error'); }
      if (mode === 'arcgis-error') return res.end(JSON.stringify({ error: { code: 498, message: 'Invalid token' } }));
      const off = Number(u.searchParams.get('resultOffset') ?? 0), n = Number(u.searchParams.get('resultRecordCount') ?? 1000);
      res.end(JSON.stringify({ type: 'FeatureCollection', features: data.slice(off, off + n), exceededTransferLimit: off + n < data.length }));
    }).listen(0, '127.0.0.1');
    await new Promise((r) => gis.once('listening', r));
    base = `http://127.0.0.1:${(gis.address() as AddressInfo).port}/arcgis/rest/services/Land/FeatureServer/0`;
  });
  after(async () => { gis.close(); await mongoose.disconnect(); });

  const waitRun = async (id: string) => {
    for (let i = 0; i < 300; i++) {
      const r = await request(app).get(q(`/runs/${id}`)).set(A(superT));
      if (r.body.status && r.body.status !== 'RUNNING') return r.body;
      await new Promise((r2) => setTimeout(r2, 50));
    }
    throw new Error('run did not finish');
  };
  const sync = async (opts: { dry?: boolean; token?: string; force?: boolean } = {}) => {
    const r = await request(app).post(q(`/sources/${sourceId}/sync?dry_run=${!!opts.dry}${opts.force ? '&force=true' : ''}`)).set(A(opts.token ?? admin)).expect(202);
    return waitRun(r.body.runId);
  };
  const titles = () => M.Title.countDocuments({ stateId: fx.bn._id, source: 'GIS' });

  describe('configuring a source', () => {
    it('only the platform administrator can create one; officers see nothing', async () => {
      const body = { name: 'Benue GIS', type: 'ARCGIS', url: base, options: { pageSize: 50 }, auth: { type: 'BEARER', secret: SECRET } };
      await request(app).post(`${api}/gis/sources`).set(A(admin)).send(body).expect(403);
      await request(app).get(`${api}/gis/sources`).set(A(officer)).expect(403);
      await request(app).post(q('/sources')).set(A(superT)).send({ ...body, url: base + '?token=abc' }).expect(400); // credentials never go in the URL
      await request(app).post(q('/sources')).set(A(superT)).send({ ...body, url: 'ftp://x.org/y' }).expect(400);
      const r = await request(app).post(q('/sources')).set(A(superT)).send(body).expect(201);
      sourceId = r.body.id;
      await request(app).post(q('/sources')).set(A(superT)).send(body).expect(409); // names are unique per state
    });

    it('the credential is stored encrypted and never comes back out', async () => {
      const raw = await M.GisSource.findById(sourceId).select('+secretEnc').lean();
      assert.match(raw.secretEnc, /^v1\./);
      assert.ok(!JSON.stringify(raw).includes(SECRET));
      const list = await request(app).get(`${api}/gis/sources`).set(A(admin)).expect(200);
      assert.equal(list.body[0].auth.hasSecret, true);
      assert.ok(!JSON.stringify(list.body).includes(SECRET) && !JSON.stringify(list.body).includes('secretEnc'));
    });

    it('testing a connection uses the stored credential, returns columns and a suggested mapping', async () => {
      data = Array.from({ length: 120 }, (_, i) => feat(i));
      seen.length = 0;
      const r = await request(app).post(q('/sources/test')).set(A(superT)).send({ sourceId, type: 'ARCGIS', url: base, options: {}, auth: { type: 'BEARER' } }).expect(200);
      assert.equal(seen[0].auth, `Bearer ${SECRET}`); // the decrypted secret reached the GIS server
      assert.equal(seen.length, 1);
      assert.equal(r.body.rowCount, 25); // a test fetches one small page only
      assert.equal(r.body.suggestedMapping.fields.file_no, 'PLOT_NO');
      assert.ok(r.body.stateLgas.includes('Makurdi'));
      assert.ok(!JSON.stringify(r.body).includes(SECRET));
      const bad = await request(app).post(q('/sources/test')).set(A(superT)).send({ type: 'ARCGIS', url: base + '/nope/../../x', options: {}, auth: { type: 'BEARER', secret: SECRET } });
      assert.ok([200, 400].includes(bad.status));
    });

    it('saves the mapping on the source', async () => {
      const fields = { file_no: 'PLOT_NO', gis_id: 'OBJECTID', owner_name: 'OWNER', lga: 'LGA_NAME', land_use: 'LANDUSE', plot_size: 'AREA_SQM', title_status: 'STATUS' };
      await request(app).put(q(`/sources/${sourceId}`)).set(A(admin)).send({}).expect(403);
      await request(app).put(q(`/sources/${sourceId}`)).set(A(superT)).send({
        name: 'Benue GIS', type: 'ARCGIS', url: base, options: { pageSize: 50 }, auth: { type: 'BEARER' }, // no secret sent: the stored one is kept
        mapping: { fields, landUseAliases: { 'mixed use': 'COMMERCIAL' } }, schedule: 'NIGHTLY',
      }).expect(200);
      const raw = await M.GisSource.findById(sourceId).select('+secretEnc').lean();
      assert.ok(raw.secretEnc, 'credential must survive an edit that does not resend it');
      assert.equal(raw.schedule, 'NIGHTLY');
    });
  });

  describe('syncing', () => {
    it('a dry run reports what would happen and changes nothing', async () => {
      seen.length = 0;
      const run = await sync({ dry: true });
      assert.equal(run.status, 'SUCCESS');
      assert.equal(run.dryRun, true);
      assert.deepEqual([run.counts.fetched, run.counts.created, run.counts.updated, run.counts.missing], [120, 120, 0, 0]);
      assert.equal(seen.length, 3); // 50 + 50 + 20: paged
      assert.equal(await titles(), 0);
      assert.equal((await M.GisSource.findById(sourceId).lean()).lastRunAt, undefined); // a dry run is not "the last sync"
    });

    it('the first real sync creates titles, links them to the GIS, and bills the ones that are billable', async () => {
      const billsBefore = await M.Bill.countDocuments({ stateId: fx.bn._id });
      const run = await sync();
      assert.equal(run.status, 'SUCCESS');
      assert.deepEqual([run.counts.created, run.counts.billsCreated], [120, 120]);
      assert.equal(await titles(), 120);
      assert.equal(await M.Bill.countDocuments({ stateId: fx.bn._id }), billsBefore + 120);
      const t = await M.Title.findOne({ stateId: fx.bn._id, fileNoKey: 'BNG1005' }).lean();
      assert.deepEqual([t.source, t.gisId, t.ownerName, t.landUse, t.plotSizeSqm, t.annualRentKobo, t.rentSource, t.status], ['GIS', '5', 'Owner 5', 'RESIDENTIAL', 405, 1_620_000, 'CALCULATED', 'ACTIVE']);
      assert.equal(t.location.type, 'Point');
      assert.ok(t.lastSyncedAt);
      const src = await M.GisSource.findById(sourceId).select('+lockedAt').lean();
      assert.equal(src.lastStatus, 'SUCCESS');
      assert.equal(src.lockedAt, undefined); // lock released
      assert.ok(await M.AuditLog.exists({ action: 'GIS_SYNC', entityId: sourceId }));
    });

    it('syncing again with no changes writes nothing new', async () => {
      const run = await sync();
      assert.deepEqual([run.counts.created, run.counts.updated, run.counts.unchanged, run.counts.missing, run.counts.billsCreated], [0, 0, 120, 0, 0]);
    });

    it('picks up changes: new owner, new land use, a renumbered file, a new parcel, a removed parcel', async () => {
      // staff set a rent by hand on parcel 7; the GIS then changes that parcel's area: the manual rent must survive
      const t7 = await M.Title.findOne({ stateId: fx.bn._id, fileNoKey: 'BNG1007' }).lean();
      await request(app).patch(`${api}/titles/${t7._id}`).set(A(admin)).send({ annualRentNaira: 99999 }).expect(200);
      data = data.filter((f) => f.properties.OBJECTID !== 9); // parcel 9 disappears from the GIS
      data[1] = feat(1, { OWNER: 'Brand New Owner' });
      data[2] = feat(2, { LANDUSE: 'Commercial' });
      data[3] = feat(3, { PLOT_NO: 'BN/G/RENUMBERED' }); // same OBJECTID, new file number
      data[7] = feat(7, { AREA_SQM: 5000 });
      data.push(feat(500));
      const run = await sync();
      assert.equal(run.status, 'SUCCESS');
      assert.deepEqual([run.counts.created, run.counts.updated, run.counts.missing, run.counts.flaggedMissing], [1, 4, 1, 1]);
      const by = (key: string) => M.Title.findOne({ stateId: fx.bn._id, fileNoKey: key }).lean();
      assert.equal((await by('BNG1001')).ownerName, 'Brand New Owner');
      assert.equal((await by('BNG1002')).landUse, 'COMMERCIAL');
      const renum = await by('BNGRENUMBERED');
      assert.equal(renum.gisId, '3'); // followed by GIS id: the same title, not a duplicate
      assert.equal(await M.Title.countDocuments({ stateId: fx.bn._id, fileNoKey: 'BNG1003' }), 0);
      const seven = await by('BNG1007');
      assert.deepEqual([seven.plotSizeSqm, seven.annualRentKobo, seven.rentSource], [5000, 9_999_900, 'MANUAL']);
      // the removed parcel is flagged for a human, still billable, and nothing was deleted
      const gone = await by('BNG1009');
      assert.deepEqual([gone.reviewFlags.includes('NOT_IN_GIS'), gone.status, !!gone.gisMissingSince], [true, 'ACTIVE', true]);
      assert.equal(await M.Title.countDocuments({ stateId: fx.bn._id, source: 'GIS' }), 121);
      // the report shows exactly what changed
      const detail = await request(app).get(q(`/runs/${run.id}`)).set(A(admin)).expect(200);
      const owner = detail.body.changes.find((c: any) => c.fileNo === 'BN/G/1001');
      assert.deepEqual([owner.fields, owner.before.ownerName, owner.after.ownerName], [['ownerName'], 'Owner 1', 'Brand New Owner']);
      assert.ok(detail.body.changes.some((c: any) => c.fileNo === 'BN/G/RENUMBERED' && c.fields.includes('fileNo')));
      // typed-in titles (not from the GIS) are never flagged
      assert.equal(await M.Title.countDocuments({ stateId: fx.bn._id, reviewFlags: 'NOT_IN_GIS', source: { $ne: 'GIS' } }), 0);
    });

    it('a parcel that comes back loses its missing flag', async () => {
      data.push(feat(9));
      const run = await sync();
      assert.equal(run.counts.missing, 0);
      const t = await M.Title.findOne({ stateId: fx.bn._id, fileNoKey: 'BNG1009' }).lean();
      assert.deepEqual([t.reviewFlags.includes('NOT_IN_GIS'), t.gisMissingSince], [false, undefined]);
    });
  });

  describe('safety', () => {
    it('a wrong mapping aborts without touching anything, and only the platform admin can override', async () => {
      const before = await M.Title.find({ stateId: fx.bn._id }).select('ownerName updatedAt').lean();
      const saved = (await M.GisSource.findById(sourceId).lean()).mapping;
      await request(app).put(q(`/sources/${sourceId}`)).set(A(superT)).send({
        name: 'Benue GIS', type: 'ARCGIS', url: base, options: { pageSize: 50 }, auth: { type: 'BEARER' }, mapping: { fields: { ...saved.fields, lga: 'OWNER' } }, // LGA mapped to the owner column
      }).expect(200);
      const run = await sync();
      assert.equal(run.status, 'ABORTED');
      assert.match(run.guard, /wrong column mapping/);
      const after = await M.Title.find({ stateId: fx.bn._id }).select('ownerName updatedAt').lean();
      assert.deepEqual(after.map((t: any) => String(t.updatedAt)), before.map((t: any) => String(t.updatedAt)));
      await request(app).post(q(`/sources/${sourceId}/sync?force=true`)).set(A(admin)).expect(403);
      await request(app).put(q(`/sources/${sourceId}`)).set(A(superT)).send({ name: 'Benue GIS', type: 'ARCGIS', url: base, options: { pageSize: 50 }, auth: { type: 'BEARER' }, mapping: saved }).expect(200);
    });

    it('a feed that has lost most of its parcels does not get them flagged as missing', async () => {
      const full = data;
      data = full.slice(0, 30); // 91 of 121 titles vanish: far over both the 50 floor and 20%
      const run = await sync();
      assert.equal(run.status, 'SUCCESS');
      assert.deepEqual([run.counts.missing, run.counts.flaggedMissing], [91, 0]);
      assert.match(run.guard, /partial or broken/);
      assert.equal(await M.Title.countDocuments({ stateId: fx.bn._id, reviewFlags: 'NOT_IN_GIS' }), 0);
      data = full;
    });

    it('only one sync runs at a time per source', async () => {
      mode = 'slow';
      const first = await request(app).post(q(`/sources/${sourceId}/sync`)).set(A(admin)).expect(202);
      const second = await request(app).post(q(`/sources/${sourceId}/sync`)).set(A(admin)).expect(409);
      assert.match(second.body.error, /already running/);
      assert.equal((await waitRun(first.body.runId)).status, 'SUCCESS');
      mode = 'ok';
      await request(app).post(q(`/sources/${sourceId}/sync`)).set(A(admin)).expect(202).then((r) => waitRun(r.body.runId));
    });

    it('a GIS server that fails marks the run FAILED, frees the lock, and leaks no credentials', async () => {
      mode = '500';
      const r1 = await sync();
      assert.deepEqual([r1.status, r1.error], ['FAILED', 'The GIS server answered 500']);
      mode = 'arcgis-error';
      const r2 = await sync();
      assert.equal(r2.status, 'FAILED');
      assert.match(r2.error, /Invalid token/);
      mode = 'ok';
      const src = await M.GisSource.findById(sourceId).select('+lockedAt').lean();
      assert.deepEqual([src.lockedAt, src.lastStatus], [undefined, 'FAILED']);
      const everything = JSON.stringify([await M.GisSyncRun.find().lean(), await M.AuditLog.find().lean()]);
      assert.ok(!everything.includes(SECRET));
      assert.equal((await sync()).status, 'SUCCESS'); // recovers on the next run
    });

    it('a crashed run does not block the source forever', async () => {
      await M.GisSource.updateOne({ _id: sourceId }, { lockedAt: new Date(Date.now() - 31 * 60_000) });
      await M.GisSyncRun.create({ stateId: fx.bn._id, sourceId, trigger: 'MANUAL', status: 'RUNNING', startedAt: new Date(Date.now() - 31 * 60_000) });
      assert.equal((await sync()).status, 'SUCCESS');
      assert.equal(await M.GisSyncRun.countDocuments({ status: 'RUNNING' }), 0);
      assert.ok(await M.GisSyncRun.exists({ status: 'FAILED', error: /Interrupted/ }));
    });
  });

  describe('visibility and tenancy', () => {
    it('lists runs newest first, and another state sees none of it', async () => {
      const runs = await request(app).get(q('/runs')).set(A(admin)).expect(200);
      assert.ok(runs.body.length >= 8);
      assert.ok(runs.body.every((r: any, i: number, a: any[]) => i === 0 || new Date(a[i - 1].startedAt) >= new Date(r.startedAt)));
      assert.ok(!('changes' in runs.body[0]));
      assert.deepEqual((await request(app).get(`${api}/gis/sources`).set(A(nsAdmin)).expect(200)).body, []);
      assert.deepEqual((await request(app).get(`${api}/gis/runs`).set(A(nsAdmin)).expect(200)).body, []);
      await request(app).get(`${api}/gis/runs/${runs.body[0].id}`).set(A(nsAdmin)).expect(404);
      await request(app).post(`${api}/gis/sources/${sourceId}/sync`).set(A(nsAdmin)).expect(404);
    });

    it('the nightly job path (service call with SCHEDULED) works the same way', async () => {
      const { startSync } = await import('../services/gis/sync');
      const { runId, done } = await startSync(sourceId, { trigger: 'SCHEDULED' });
      await done;
      const run = await M.GisSyncRun.findById(runId).lean();
      assert.deepEqual([run.status, run.trigger, run.triggeredBy], ['SUCCESS', 'SCHEDULED', undefined]);
    });

    it('deleting a source is blocked while it runs, and allowed after', async () => {
      mode = 'slow';
      const r = await request(app).post(q(`/sources/${sourceId}/sync`)).set(A(admin)).expect(202);
      await request(app).delete(q(`/sources/${sourceId}`)).set(A(superT)).expect(409);
      await waitRun(r.body.runId);
      mode = 'ok';
      await request(app).delete(q(`/sources/${sourceId}`)).set(A(superT)).expect(204);
      assert.equal(await M.GisSource.countDocuments(), 0);
      assert.equal(await M.Title.countDocuments({ stateId: fx.bn._id, source: 'GIS' }) > 100, true); // titles are kept
    });
  });
});
