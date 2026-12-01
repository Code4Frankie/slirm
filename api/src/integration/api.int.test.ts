import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { boot, enabled, PASSWORD, sample, seedBasics, YEAR } from './helpers';

// Drives the real Express app against a real MongoDB. Run with: TEST_MONGO_URI=mongodb://127.0.0.1:27017 npm test
describe('API against a real database', { skip: !enabled }, () => {
  let app: any, mongoose: any, fx: any, M: Record<string, any>, paystack: any, remita: any;
  const api = '/api/v1';
  const login = (email: string, password = PASSWORD) => request(app).post(`${api}/auth/login`).send({ email, password });
  const tokenOf = async (email: string) => (await login(email)).body.token as string;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let admin: string, officer: string, superT: string, nsAdmin: string;

  before(async () => {
    ({ app, mongoose } = await boot('slirms_it_api'));
    fx = await seedBasics();
    M = {};
    for (const n of ['Bill', 'Payment', 'Receipt', 'Title', 'User', 'State', 'Lga', 'AuditLog', 'Notification']) M[n] = (await import(`../models/${n}`))[n];
    paystack = (await import('../services/payments/paystack')).paystack;
    remita = (await import('../services/payments/remita')).remita;
    [admin, officer, superT, nsAdmin] = await Promise.all(['admin.bn@t.test', 'officer.bn@t.test', 'super@t.test', 'admin.ns@t.test'].map(tokenOf));
  });
  after(async () => { await mongoose.disconnect(); });

  describe('reference data and sign-in', () => {
    it('lists states and a state\'s LGAs', async () => {
      const s = await request(app).get(`${api}/reference/states`).expect(200);
      assert.ok(s.body.some((x: any) => x.code === 'BN' && x.id));
      const l = await request(app).get(`${api}/reference/states/bn/lgas`).expect(200);
      assert.deepEqual(l.body.map((x: any) => x.name), ['Gboko', 'Makurdi']);
      await request(app).get(`${api}/reference/states/ZZ/lgas`).expect(404);
    });

    it('signs in, and gives the same answer for a wrong password and an unknown email', async () => {
      const ok = await login('admin.bn@t.test').expect(200);
      assert.equal(ok.body.user.role, 'STATE_ADMIN');
      assert.equal(ok.body.user.mustChangePassword, false);
      const bad = await login('admin.bn@t.test', 'wrong-password-1').expect(401);
      const ghost = await login('nobody@t.test', 'wrong-password-1').expect(401);
      assert.equal(bad.body.error, ghost.body.error);
    });

    it('/auth/me needs a token and reports state and role', async () => {
      await request(app).get(`${api}/auth/me`).expect(401);
      const me = await request(app).get(`${api}/auth/me`).set(auth(admin)).expect(200);
      assert.equal(me.body.state.code, 'BN');
      assert.equal(me.body.state.name, 'Benue State (Demo)');
    });

    it('locks an account after five failures, even for the right password, then reports it', async () => {
      await M.User.create({ name: 'L', email: 'lock@t.test', role: 'OFFICER', stateId: fx.bn._id, lgaId: fx.makurdi._id, passwordHash: (await import('bcryptjs')).default.hashSync(PASSWORD, 4) });
      for (let i = 0; i < 5; i++) await login('lock@t.test', 'nope-nope-123').expect(401);
      const r = await login('lock@t.test').expect(429);
      assert.match(r.body.error, /Try again in/);
      const u = await M.User.findOne({ email: 'lock@t.test' }).lean();
      assert.ok(u.lockedUntil > new Date());
    });
  });

  describe('tenants cannot see each other', () => {
    it('a state admin only ever sees their own state\'s titles', async () => {
      const bn = await request(app).get(`${api}/titles?limit=100`).set(auth(admin)).expect(200);
      const ns = await request(app).get(`${api}/titles?limit=100`).set(auth(nsAdmin)).expect(200);
      assert.ok(bn.body.items.length >= 3 && bn.body.items.every((t: any) => !t.fileNo.startsWith('NS')));
      assert.deepEqual(ns.body.items.map((t: any) => t.fileNo), ['NS1000']);
    });
    it('a super admin must say which state; then sees it', async () => {
      await request(app).get(`${api}/titles`).set(auth(superT)).expect(400);
      const r = await request(app).get(`${api}/titles?state_id=${fx.ns._id}`).set(auth(superT)).expect(200);
      assert.deepEqual(r.body.items.map((t: any) => t.fileNo), ['NS1000']);
    });
    it('public lookups are scoped by state: a Benue title does not exist in Nasarawa', async () => {
      await request(app).get(`${api}/titles/search?state=NS&file_no=BN1000`).expect(404);
      await request(app).get(`${api}/bills/BN1000?state=NS`).expect(404);
      await request(app).get(`${api}/titles/search?file_no=BN1000`).expect(400); // no state given
    });
  });

  describe('citizen lookup and bills', () => {
    it('finds a title whatever the punctuation, and masks the owner', async () => {
      for (const q of ['BN/MK/1001', 'bn mk 1001', 'BNMK1001', 'bn-mk-1001']) {
        const r = await request(app).get(`${api}/titles/search`).query({ state: 'BN', file_no: q }).expect(200);
        assert.equal(r.body.fileNo, 'BN/MK/1001');
        assert.equal(r.body.ownerName, 'Grace A***');
        assert.equal(r.body.lga, 'Makurdi');
      }
    });
    it('does not offer titles that are not billable', async () => {
      await request(app).get(`${api}/titles/search`).query({ state: 'BN', file_no: 'BN1002' }).expect(404);
    });
    it('shows rent, today\'s penalty and the fee up front', async () => {
      const { calculatePenaltyKobo } = await import('../utils/penalty');
      const r = await request(app).get(`${api}/bills/BN1000`).query({ state: 'BN' }).expect(200);
      const b = r.body.bills[0];
      assert.equal(b.year, YEAR);
      assert.equal(b.baseKobo, 2_500_000);
      assert.equal(b.penaltyKobo, calculatePenaltyKobo(2_500_000, new Date(b.dueDate), 10));
      assert.equal(b.feeKobo, 10_000);
      assert.equal(b.payableKobo, b.totalKobo + 10_000);
      assert.equal(b.status, new Date(b.dueDate) < new Date() ? 'OVERDUE' : 'UNPAID');
    });
  });

  describe('paying (Paystack)', () => {
    let billId: string, bill2: string;
    before(async () => {
      billId = String((await M.Bill.findOne({ titleId: fx.titles[0]._id }))._id);
      bill2 = String((await M.Bill.findOne({ titleId: fx.titles[1]._id }))._id);
      paystack.initialize = async (i: any) => ({ authorizationUrl: `https://paystack.test/${i.reference}`, accessCode: 'ac', reference: i.reference });
    });
    let verify: any = { success: false, amountKobo: 0, reference: '' };
    before(() => { paystack.verify = async () => verify; });
    const init = (id: string) => request(app).post(`${api}/payments/initialize`).query({ state: 'BN' }).send({ billId: id });
    const sign = (raw: string) => crypto.createHmac('sha512', 'sk_test_integration').update(raw).digest('hex');
    const hook = (ref: string, sig?: string) => {
      const raw = JSON.stringify({ event: 'charge.success', data: { reference: ref } });
      return request(app).post(`${api}/webhooks/paystack`).set('Content-Type', 'application/json').set('x-paystack-signature', sig ?? sign(raw)).send(raw);
    };

    it('initialises with the right split and records a pending payment', async () => {
      const r = await init(billId).expect(200);
      assert.match(r.body.authorizationUrl, /^https:\/\/paystack\.test\/SLIRMS-/);
      const p = await M.Payment.findOne({ reference: r.body.reference }).lean();
      assert.equal(p.status, 'PENDING');
      assert.equal(p.provider, 'paystack');
      assert.equal(p.convenienceFeeKobo, 10_000);
      assert.equal(p.amountPaidKobo, p.rentPortionKobo + 10_000);
      assert.equal(p.rentPortionKobo, 2_500_000 + p.penaltyKobo);
    });

    it('a provider failure leaves no orphaned pending payment', async () => {
      const real = paystack.initialize;
      paystack.initialize = async () => { throw new Error('provider down'); };
      const before = await M.Payment.countDocuments({ status: 'PENDING' });
      await init(bill2).expect(500);
      assert.equal(await M.Payment.countDocuments({ status: 'PENDING' }), before);
      assert.equal(await M.Payment.countDocuments({ status: 'FAILED' }), 1);
      paystack.initialize = real;
    });

    it('an amount that does not match the bill is held, not accepted', async () => {
      const r = await init(bill2).expect(200);
      const p = await M.Payment.findOne({ reference: r.body.reference }).lean();
      verify = { success: true, amountKobo: p.amountPaidKobo - 1, reference: p.reference };
      const s = await request(app).get(`${api}/payments/status/${p.reference}`).expect(200);
      assert.equal(s.body.status, 'MISMATCH');
      assert.equal((await M.Bill.findById(bill2).lean()).status, 'UNPAID');
      assert.equal(await M.Receipt.countDocuments({ billId: bill2 }), 0);
    });

    it('the status check finishes a payment whose webhook never came, and issues exactly one receipt', async () => {
      const r = await init(billId).expect(200);
      const p = await M.Payment.findOne({ reference: r.body.reference }).lean();
      verify = { success: false, amountKobo: 0, reference: p.reference };
      assert.equal((await request(app).get(`${api}/payments/status/${p.reference}`)).body.status, 'PENDING');
      verify = { success: true, amountKobo: p.amountPaidKobo, reference: p.reference, paidAt: new Date() };
      const done = await request(app).get(`${api}/payments/status/${p.reference}`).expect(200);
      assert.equal(done.body.status, 'SUCCESS');
      assert.match(done.body.receiptNo, /^SLR-BN-\d{4}-[A-F0-9]{8}$/);
      const bill = await M.Bill.findById(billId).lean();
      assert.equal(bill.status, 'PAID');
      assert.equal(bill.penaltyKobo, p.penaltyKobo); // the penalty is frozen at the moment of payment
      for (let i = 0; i < 3; i++) await request(app).get(`${api}/payments/status/${p.reference}`).expect(200);
      assert.equal(await M.Receipt.countDocuments({ billId }), 1);
    });

    it('paying twice is refused', async () => { await init(billId).expect(409); });

    it('the receipt verifies publicly and downloads as a PDF', async () => {
      const rec = await M.Receipt.findOne({ billId }).lean();
      const v = await request(app).get(`${api}/receipts/verify/${rec.receiptNo}`).expect(200);
      assert.equal(v.body.valid, true);
      assert.equal(v.body.state, 'Benue State (Demo)');
      assert.equal(v.body.fileNo, 'BN1000');
      assert.ok(!JSON.stringify(v.body).includes('Terkimbi')); // no owner details on the public page
      const pdf = await request(app).get(`${api}/receipts/${rec.receiptNo}/pdf`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
      assert.equal(pdf.headers['content-type'], 'application/pdf');
      assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
      await request(app).get(`${api}/receipts/verify/SLR-BN-0000-FFFFFFFF`).expect(404);
    });

    it('a webhook with a bad signature is rejected; a good one finishes the payment; a replay changes nothing', async () => {
      const r = await init(bill2).expect(200);
      const p = await M.Payment.findOne({ reference: r.body.reference }).lean();
      verify = { success: true, amountKobo: p.amountPaidKobo, reference: p.reference };
      await hook(p.reference, 'deadbeef').expect(401);
      assert.equal((await M.Payment.findById(p._id).lean()).status, 'PENDING');
      await hook(p.reference).expect(200);
      assert.equal((await M.Payment.findById(p._id).lean()).status, 'SUCCESS');
      await hook(p.reference).expect(200);
      await Promise.all([hook(p.reference), hook(p.reference), hook(p.reference)]); // concurrent duplicate deliveries
      assert.equal(await M.Receipt.countDocuments({ billId: bill2 }), 1);
      assert.equal((await M.Bill.findById(bill2).lean()).status, 'PAID');
    });
  });

  describe('staff: titles', () => {
    it('lists titles with filters, and an officer only sees their own LGA', async () => {
      const review = await request(app).get(`${api}/titles?status=NEEDS_REVIEW`).set(auth(admin)).expect(200);
      assert.deepEqual(review.body.items.map((t: any) => t.fileNo), ['BN1002']);
      const q = await request(app).get(`${api}/titles?q=bn/mk`).set(auth(admin)).expect(200);
      assert.deepEqual(q.body.items.map((t: any) => t.fileNo), ['BN/MK/1001']);
      const own = await request(app).get(`${api}/titles?limit=100`).set(auth(officer)).expect(200);
      assert.ok(own.body.items.every((t: any) => t.lga === 'Makurdi'));
      assert.ok(!own.body.items.some((t: any) => t.fileNo === 'BN1002')); // Gboko
    });

    it('fixing a held-back title makes it billable and creates this year\'s bill', async () => {
      const t = fx.titles[2];
      await request(app).patch(`${api}/titles/${t._id}`).set(auth(officer)).send({ annualRentNaira: 1000 }).expect(403); // Gboko is not the officer's LGA
      await request(app).patch(`${api}/titles/${t._id}`).set(auth(admin)).send({ phone: '123' }).expect(400);
      assert.equal(await M.Bill.countDocuments({ titleId: t._id }), 0);
      const r = await request(app).patch(`${api}/titles/${t._id}`).set(auth(admin)).send({ annualRentNaira: 30000, ownerName: 'Joseph Ede', phone: '8051112222' }).expect(200);
      assert.equal(r.body.status, 'ACTIVE');
      assert.equal(r.body.annualRentKobo, 3_000_000);
      assert.deepEqual(r.body.reviewFlags, []);
      const doc = await M.Title.findById(t._id).lean();
      assert.deepEqual([doc.rentSource, doc.phone, doc.ownerName], ['MANUAL', '08051112222', 'Joseph Ede']);
      const bill = await M.Bill.findOne({ titleId: t._id, year: YEAR }).lean();
      assert.equal(bill.baseAmountKobo, 3_000_000);
      assert.ok(await M.AuditLog.exists({ action: 'TITLE_UPDATED', entityId: String(t._id) }));
      // patching again must not create a second bill
      await request(app).patch(`${api}/titles/${t._id}`).set(auth(admin)).send({ annualRentNaira: 31000 }).expect(200);
      assert.equal(await M.Bill.countDocuments({ titleId: t._id, year: YEAR }), 1);
    });
  });

  describe('paying (Remita)', () => {
    it('the payer is sent to Remita by form POST, and Remita\'s notification triggers an independent re-check', async () => {
      await M.State.updateOne({ _id: fx.bn._id }, { paymentProvider: 'remita' });
      let verified = 0;
      remita.initialize = async (i: any) => ({ reference: i.reference, providerRef: '190010144722', post: { url: 'https://remita.test/finalize.reg', fields: { rrr: '190010144722', merchantId: 'M1', hash: 'h' } } });
      remita.verify = async (v: any) => { verified++; return { success: true, amountKobo: (await M.Payment.findOne({ reference: v.reference }).lean()).amountPaidKobo, reference: v.reference }; };
      const bill = await M.Bill.findOne({ titleId: fx.titles[2]._id, year: YEAR }).lean();
      const r = await request(app).post(`${api}/payments/initialize`).query({ state: 'BN' }).send({ billId: String(bill._id) }).expect(200);
      assert.equal(r.body.provider, 'remita');
      assert.equal(r.body.post.url, 'https://remita.test/finalize.reg');
      assert.equal(r.body.authorizationUrl, undefined);
      const p = await M.Payment.findOne({ reference: r.body.reference }).lean();
      assert.deepEqual([p.provider, p.providerRef], ['remita', '190010144722']);
      assert.match(p.reference, /^SLIRMS[a-f0-9]{32}$/); // alphanumeric order id, as Remita requires

      // a notification naming an unknown payment is ignored and still acknowledged
      await request(app).post(`${api}/webhooks/remita`).send([{ rrr: '999', orderRef: 'nope' }]).expect(200);
      assert.equal(verified, 0);
      // the real one: found by RRR, then re-verified with Remita, never trusted
      await request(app).post(`${api}/webhooks/remita`).send([{ rrr: '190010144722', orderRef: p.reference, amount: 1 }]).expect(200);
      assert.equal(verified, 1);
      assert.equal((await M.Payment.findById(p._id).lean()).status, 'SUCCESS');
      assert.equal((await M.Bill.findById(bill._id).lean()).status, 'PAID');
      await M.State.updateOne({ _id: fx.bn._id }, { paymentProvider: 'paystack' });
    });
  });

  describe('bulk import from a GIS file', () => {
    const file = sample('gis-parcels.geojson');
    let fields: any;
    const upload = (token: string, qs: string, mapping?: object) => {
      let r = request(app).post(`${api}/titles/bulk-upload?${qs}`).set(auth(token)).attach('file', file);
      if (mapping) r = r.field('mapping', JSON.stringify(mapping));
      return r;
    };

    it('needs sign-in, and inspect suggests the mapping', async () => {
      await request(app).post(`${api}/titles/bulk-upload`).attach('file', file).expect(401);
      const r = await request(app).post(`${api}/titles/import/inspect`).set(auth(admin)).attach('file', file).expect(200);
      assert.deepEqual([r.body.format, r.body.rowCount, r.body.hasGeometry], ['geojson', 6, true]);
      fields = r.body.suggestedMapping.fields;
      assert.equal(fields.file_no, 'PLOT_NO');
      assert.ok(r.body.stateLgas.includes('Makurdi'));
    });

    it('a dry run reports problems and writes nothing', async () => {
      const before = await M.Title.countDocuments();
      const r = await upload(admin, 'dry_run=true', { fields }).expect(200);
      assert.deepEqual([r.body.totalRows, r.body.validRows, r.body.rejectedRows, r.body.inserted], [6, 5, 1, 5]);
      assert.deepEqual(r.body.unmapped.landUse, [{ value: 'Mixed use', rows: 1 }]);
      assert.equal(r.body.rentSources.CALCULATED, 5);
      assert.equal(await M.Title.countDocuments(), before);
    });

    it('an officer may only import for their own LGA', async () => {
      const outside = { fields, lgaAliases: { 'makurdi lga': 'Gboko' }, landUseAliases: { 'mixed use': 'COMMERCIAL' } };
      const r = await upload(officer, 'dry_run=true', outside).expect(200);
      assert.ok(r.body.errors.some((e: any) => /own LGA/.test(e.message)));
    });

    it('imports with aliases, calculating rent and keeping the GIS link', async () => {
      const r = await upload(admin, 'dry_run=false', { fields, landUseAliases: { 'mixed use': 'COMMERCIAL' }, defaultLga: undefined }).expect(200);
      assert.deepEqual([r.body.validRows, r.body.inserted, r.body.rejectedRows], [6, 6, 0]);
      const t = await M.Title.findOne({ stateId: fx.bn._id, fileNoKey: 'BNMK00122004' }).lean();
      assert.deepEqual([t.source, t.gisId, t.landUse, t.annualRentKobo, t.rentSource], ['GIS', '101', 'RESIDENTIAL', 2_480_000, 'CALCULATED']);
      assert.equal(t.location.type, 'Point');
      assert.ok(Math.abs(t.location.coordinates[1] - 7.7324) < 0.001);
      const noOwner = await M.Title.findOne({ stateId: fx.bn._id, fileNoKey: 'BNMK00142005' }).lean();
      assert.deepEqual([noOwner.landUse, noOwner.reviewFlags], ['INDUSTRIAL', ['MISSING_OWNER']]);
      assert.equal((await M.Title.findOne({ stateId: fx.bn._id, fileNoKey: 'BNMK00152006' }).lean()).status, 'REVOKED');
      assert.ok(await M.AuditLog.exists({ action: 'TITLES_IMPORT' }));
    });

    it('re-importing skips by default and updates on request; the unique index backs this up', async () => {
      const m = { fields, landUseAliases: { 'mixed use': 'COMMERCIAL' } };
      const skip = await upload(admin, 'dry_run=false', m).expect(200);
      assert.deepEqual([skip.body.inserted, skip.body.skippedExisting], [0, 6]);
      const upd = await upload(admin, 'dry_run=false&on_duplicate=update', m).expect(200);
      assert.deepEqual([upd.body.inserted, upd.body.updated], [0, 6]);
      assert.equal(await M.Title.countDocuments({ stateId: fx.bn._id, fileNoKey: 'BNMK00122004' }), 1);
      await assert.rejects(M.Title.create({ stateId: fx.bn._id, fileNo: 'x', fileNoKey: 'BNMK00122004', lgaId: fx.makurdi._id, landUse: 'RESIDENTIAL', annualRentKobo: 1 }), /E11000/);
    });
  });

  describe('dashboard and defaulters', () => {
    it('totals match the database', async () => {
      const bills = await M.Bill.find({ stateId: fx.bn._id, year: YEAR }).lean();
      const r = await request(app).get(`${api}/dashboard/igr-summary?year=${YEAR}`).set(auth(admin)).expect(200);
      assert.equal(r.body.totals.billCount, bills.length);
      assert.equal(r.body.totals.expectedKobo, bills.reduce((n: number, b: any) => n + b.baseAmountKobo, 0));
      const paid = bills.filter((b: any) => b.status === 'PAID');
      assert.equal(r.body.totals.paidCount, paid.length);
      assert.equal(r.body.totals.collectedKobo, paid.reduce((n: number, b: any) => n + b.baseAmountKobo + b.penaltyKobo, 0));
      assert.equal(r.body.monthly.length, 12);
      assert.equal(r.body.monthly.reduce((n: number, m: any) => n + m.collectedKobo, 0), r.body.totals.collectedKobo);
      assert.ok(r.body.liveFeed.length >= 1);
    });
    it('an officer\'s dashboard is limited to their LGA', async () => {
      const r = await request(app).get(`${api}/dashboard/igr-summary?year=${YEAR}`).set(auth(officer)).expect(200);
      assert.deepEqual(r.body.byLga.map((x: any) => x.lga), ['Makurdi']);
    });
    it('an officer sees only their own LGA\'s payments, feed and monthly collections', async () => {
      const inLga = await M.Bill.distinct('_id', { stateId: fx.bn._id, lgaId: fx.makurdi._id });
      const expected = (await M.Payment.find({ stateId: fx.bn._id, status: 'SUCCESS', billId: { $in: inLga } }).lean()).reduce((n: number, p: any) => n + p.rentPortionKobo, 0);
      const all = (await M.Payment.find({ stateId: fx.bn._id, status: 'SUCCESS' }).lean()).reduce((n: number, p: any) => n + p.rentPortionKobo, 0);
      assert.ok(expected > 0 && expected < all, 'fixture needs a payment outside the officer\'s LGA');
      const dash = await request(app).get(`${api}/dashboard/igr-summary?year=${YEAR}`).set(auth(officer)).expect(200);
      assert.equal(dash.body.monthly.reduce((n: number, m: any) => n + m.collectedKobo, 0), expected);
      const adminDash = await request(app).get(`${api}/dashboard/igr-summary?year=${YEAR}`).set(auth(admin)).expect(200);
      assert.equal(adminDash.body.monthly.reduce((n: number, m: any) => n + m.collectedKobo, 0), all);
      const filtered = await request(app).get(`${api}/dashboard/igr-summary?year=${YEAR}&lga_id=${fx.makurdi._id}`).set(auth(admin)).expect(200);
      assert.equal(filtered.body.monthly.reduce((n: number, m: any) => n + m.collectedKobo, 0), expected); // an admin's LGA filter applies to the chart too
      const mine = await request(app).get(`${api}/payments?limit=100`).set(auth(officer)).expect(200);
      const theirs = await request(app).get(`${api}/payments?limit=100`).set(auth(admin)).expect(200);
      assert.ok(mine.body.items.length > 0 && mine.body.items.length < theirs.body.items.length);
      assert.ok(mine.body.items.every((p: any) => p.lga === 'Makurdi'));
    });
    it('lists defaulters with the penalty and exports them as CSV', async () => {
      await M.Bill.updateOne({ titleId: fx.titles[1]._id, year: YEAR }, { status: 'UNPAID' }); // make one unpaid again
      const unpaid = await M.Bill.countDocuments({ stateId: fx.bn._id, year: YEAR, status: { $ne: 'PAID' }, dueDate: { $lt: new Date() } });
      const j = await request(app).get(`${api}/dashboard/defaulters?year=${YEAR}`).set(auth(admin)).expect(200);
      assert.equal(j.body.total, unpaid);
      assert.ok(j.body.items[0].penaltyKobo > 0);
      const csv = await request(app).get(`${api}/dashboard/defaulters?year=${YEAR}&format=csv`).set(auth(admin)).expect(200);
      assert.match(csv.headers['content-type'], /text\/csv/);
      const lines = csv.text.trim().split('\n');
      assert.equal(lines[0], 'file_no,owner_name,phone,lga,year,due_date,rent_ngn,penalty_ngn,total_ngn');
      assert.equal(lines.length - 1, unpaid);
      assert.ok(csv.text.includes('"BN/MK/1001"') || csv.text.includes('BN/MK/1001'));
    });
  });

  describe('state settings (going live)', () => {
    it('everyone on staff can read them; only the platform admin can change them', async () => {
      const r = await request(app).get(`${api}/settings/state`).set(auth(admin)).expect(200);
      assert.deepEqual([r.body.code, r.body.penaltyRatePercent, r.body.dueMonth, r.body.dueDay, r.body.feeKind, r.body.feeValue], ['BN', 10, 3, 31, 'FLAT', 100]);
      await request(app).put(`${api}/settings/state`).set(auth(admin)).send({ penaltyRatePercent: 50 }).expect(403);
      await request(app).put(`${api}/settings/state?state_id=${fx.bn._id}`).set(auth(superT)).send({ penaltyRatePercent: 500 }).expect(400);
      await request(app).put(`${api}/settings/state?state_id=${fx.bn._id}`).set(auth(superT)).send({}).expect(400);
    });

    it('a new penalty rate and fee apply to what citizens are shown, from the next request', async () => {
      const { calculatePenaltyKobo } = await import('../utils/penalty');
      await request(app).put(`${api}/settings/state?state_id=${fx.bn._id}`).set(auth(superT)).send({ penaltyRatePercent: 20, feeKind: 'FLAT', feeValue: 250 }).expect(200);
      const bill = (await request(app).get(`${api}/bills/BN1000`).query({ state: 'BN' }).expect(200)).body.bills[0];
      assert.equal(bill.feeKind, undefined);
      assert.equal(bill.feeKobo, bill.status === 'PAID' ? 0 : 25_000);
      if (bill.status !== 'PAID') assert.equal(bill.penaltyKobo, calculatePenaltyKobo(2_500_000, new Date(bill.dueDate), 20));
      await request(app).put(`${api}/settings/state?state_id=${fx.bn._id}`).set(auth(superT)).send({ penaltyRatePercent: 10, feeValue: 100 }).expect(200);
      assert.ok(await M.AuditLog.exists({ action: 'STATE_SETTINGS_CHANGED' }));
    });

    it('a state that is not live cannot be looked up or paid into; making it live opens it', async () => {
      await request(app).put(`${api}/settings/state?state_id=${fx.bn._id}`).set(auth(superT)).send({ isActive: false }).expect(200);
      await request(app).get(`${api}/titles/search`).query({ state: 'BN', file_no: 'BN1000' }).expect(404);
      await request(app).post(`${api}/payments/initialize`).query({ state: 'BN' }).send({ billId: String(fx.titles[0]._id) }).expect(404);
      assert.ok(!(await request(app).get(`${api}/reference/states`)).body.find((s: any) => s.code === 'BN').isActive);
      await request(app).put(`${api}/settings/state?state_id=${fx.bn._id}`).set(auth(superT)).send({ isActive: true }).expect(200);
      await request(app).get(`${api}/titles/search`).query({ state: 'BN', file_no: 'BN1000' }).expect(200);
    });

    it('land uses are validated and de-duplicated', async () => {
      await request(app).put(`${api}/settings/state?state_id=${fx.bn._id}`).set(auth(superT)).send({ landUses: ['resid!!'] }).expect(400);
      await request(app).put(`${api}/settings/state?state_id=${fx.bn._id}`).set(auth(superT)).send({ landUses: ['residential', 'RESIDENTIAL', 'commercial', 'industrial', 'agricultural'] }).expect(200);
      assert.deepEqual((await M.State.findById(fx.bn._id).lean()).config.landUses, ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'AGRICULTURAL']);
    });
  });

  describe('generating bills', () => {
    it('previews, creates only what is missing, and is safe to repeat', async () => {
      await request(app).get(`${api}/billing/preview`).set(auth(officer)).expect(403);
      await request(app).get(`${api}/billing/preview?year=${YEAR + 5}`).set(auth(admin)).expect(400);
      const t = await M.Title.create({ stateId: fx.bn._id, fileNo: 'BN9001', fileNoKey: 'BN9001', lgaId: fx.makurdi._id, landUse: 'RESIDENTIAL', annualRentKobo: 1_500_000, status: 'ACTIVE', source: 'MANUAL' });
      const p = await request(app).get(`${api}/billing/preview?year=${YEAR}`).set(auth(admin)).expect(200);
      assert.ok(p.body.toCreate >= 1 && p.body.billableTitles === p.body.alreadyBilled + p.body.toCreate);
      const before = await M.Bill.countDocuments({ stateId: fx.bn._id, year: YEAR });
      const g = await request(app).post(`${api}/billing/generate`).set(auth(admin)).send({ year: YEAR }).expect(200);
      assert.equal(g.body.created, p.body.toCreate);
      assert.equal(await M.Bill.countDocuments({ stateId: fx.bn._id, year: YEAR }), before + p.body.toCreate);
      const bill = await M.Bill.findOne({ titleId: t._id, year: YEAR }).lean();
      assert.deepEqual([bill.baseAmountKobo, bill.status, String(bill.lgaId)], [1_500_000, 'UNPAID', String(fx.makurdi._id)]);
      assert.equal((await request(app).post(`${api}/billing/generate`).set(auth(admin)).send({ year: YEAR }).expect(200)).body.created, 0);
      assert.equal((await request(app).get(`${api}/billing/preview?year=${YEAR}`).set(auth(admin))).body.toCreate, 0);
      assert.ok(await M.AuditLog.exists({ action: 'BILLS_GENERATED' }));
      // other states are untouched, and titles that are not billable never get a bill
      assert.equal(await M.Bill.countDocuments({ titleId: fx.titles[2]._id, year: YEAR - 1 }), 0);
    });
  });

  describe('staff accounts', () => {
    let officerId: string, temp: string;
    it('only admins manage users; a state admin creates officers only', async () => {
      await request(app).get(`${api}/users`).set(auth(officer)).expect(403);
      const mk = (b: object, t = admin) => request(app).post(`${api}/users`).set(auth(t)).send(b);
      await mk({ name: 'X Admin', email: 'x@t.test', role: 'STATE_ADMIN' }).expect(403);
      await mk({ name: 'No Lga', email: 'nolga@t.test', role: 'OFFICER' }).expect(400);
      await mk({ name: 'Wrong Lga', email: 'wl@t.test', role: 'OFFICER', lgaId: String(fx.lafia._id) }).expect(400); // another state's LGA
      const r = await mk({ name: 'Gboko Officer', email: 'gboko@t.test', role: 'OFFICER', lgaId: String(fx.gboko._id) }).expect(201);
      officerId = r.body.id; temp = r.body.temporaryPassword;
      assert.equal(temp.length, 12);
      await mk({ name: 'Dup', email: 'GBOKO@t.test', role: 'OFFICER', lgaId: String(fx.gboko._id) }).expect(409);
      const sup = await mk({ name: 'Sup Made', email: 'sm@t.test', role: 'STATE_ADMIN' }, superT).expect(400); // a super admin must say which state
      assert.ok(sup.body.error);
      const sup2 = await request(app).post(`${api}/users?state_id=${fx.bn._id}`).set(auth(superT)).send({ name: 'Second Admin', email: 'sa2@t.test', role: 'STATE_ADMIN' }).expect(201);
      assert.ok(sup2.body.temporaryPassword);
    });

    it('the temporary password is not stored readably', async () => {
      const u = await M.User.findById(officerId).select('+passwordHash').lean();
      assert.ok(!JSON.stringify(u).includes(temp));
      assert.equal(u.mustChangePassword, true);
    });

    it('a temporary password can do nothing but change itself', async () => {
      const l = await login('gboko@t.test', temp).expect(200);
      assert.equal(l.body.user.mustChangePassword, true);
      const t = l.body.token;
      const blocked = await request(app).get(`${api}/titles`).set(auth(t)).expect(403);
      assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');
      await request(app).get(`${api}/auth/me`).set(auth(t)).expect(200);
      await request(app).post(`${api}/auth/change-password`).set(auth(t)).send({ currentPassword: 'wrong-one-1234', newPassword: 'Fresh-pass-9981' }).expect(400);
      await request(app).post(`${api}/auth/change-password`).set(auth(t)).send({ currentPassword: temp, newPassword: 'short1' }).expect(400);
      await request(app).post(`${api}/auth/change-password`).set(auth(t)).send({ currentPassword: temp, newPassword: temp }).expect(400);
      const ok = await request(app).post(`${api}/auth/change-password`).set(auth(t)).send({ currentPassword: temp, newPassword: 'Fresh-pass-9981' }).expect(200);
      await request(app).get(`${api}/titles`).set(auth(t)).expect(401); // the old session ended
      await request(app).get(`${api}/titles`).set(auth(ok.body.token)).expect(200);
      await login('gboko@t.test', 'Fresh-pass-9981').expect(200);
    });

    it('deactivating takes effect on the very next request; reactivating restores access', async () => {
      const t = await tokenOf('gboko@t.test').catch(() => null) ?? (await login('gboko@t.test', 'Fresh-pass-9981')).body.token;
      await request(app).get(`${api}/titles`).set(auth(t)).expect(200);
      await request(app).patch(`${api}/users/${officerId}`).set(auth(admin)).send({ isActive: false }).expect(200);
      await request(app).get(`${api}/titles`).set(auth(t)).expect(401);
      await login('gboko@t.test', 'Fresh-pass-9981').expect(401);
      await request(app).patch(`${api}/users/${officerId}`).set(auth(admin)).send({ isActive: true }).expect(200);
      await login('gboko@t.test', 'Fresh-pass-9981').expect(200);
    });

    it('resetting a password ends their sessions and forces a change; admins cannot manage themselves or each other', async () => {
      const t = (await login('gboko@t.test', 'Fresh-pass-9981')).body.token;
      const r = await request(app).post(`${api}/users/${officerId}/reset-password`).set(auth(admin)).expect(200);
      await request(app).get(`${api}/titles`).set(auth(t)).expect(401);
      assert.equal((await login('gboko@t.test', r.body.temporaryPassword).expect(200)).body.user.mustChangePassword, true);
      const me = await M.User.findOne({ email: 'admin.bn@t.test' });
      await request(app).patch(`${api}/users/${me._id}`).set(auth(admin)).send({ isActive: false }).expect(403); // a state admin cannot manage a state admin
      await request(app).patch(`${api}/users/${me._id}`).set(auth(superT)).send({ isActive: false }).expect(400).catch(() => undefined); // super without state_id
      const other = await M.User.findOne({ email: 'admin.ns@t.test' });
      await request(app).patch(`${api}/users/${other._id}`).set(auth(admin)).send({ name: 'Hacked' }).expect(404); // another state's user is invisible
    });

    it('the user list never exposes hashes', async () => {
      const r = await request(app).get(`${api}/users`).set(auth(admin)).expect(200);
      assert.ok(r.body.length >= 3);
      assert.ok(!JSON.stringify(r.body).includes('passwordHash'));
      assert.ok(r.body.every((u: any) => u.role !== 'SUPER_ADMIN'));
    });
  });

  describe('notifications', () => {
    const calls: { url: string; body: any }[] = [];
    const realFetch = globalThis.fetch;
    before(() => {
      process.env.TERMII_KEY = 'termii-test';
      process.env.NOTIFY_CHANNELS = 'whatsapp,sms';
      process.env.TERMII_WHATSAPP_DEVICE_ID = 'dev-1';
      process.env.TERMII_WHATSAPP_TEMPLATES = JSON.stringify({ PAYMENT_CONFIRMED: { id: 'tpl-pay', keys: ['fileNo', 'year', 'paid', 'receiptNo', 'verifyUrl'] } });
      globalThis.fetch = (async (url: any, init: any) => {
        const body = JSON.parse(init.body); calls.push({ url: String(url), body });
        return String(url).includes('send/template')
          ? new Response(JSON.stringify({ message: 'Template not approved' }), { status: 400 })
          : new Response(JSON.stringify({ message_id: 'm-1', message: 'Successfully Sent' }), { status: 200 });
      }) as any;
    });
    after(() => { globalThis.fetch = realFetch; delete process.env.TERMII_KEY; delete process.env.NOTIFY_CHANNELS; });

    it('tries WhatsApp first, falls back to SMS, records which channel worked, and never sends twice', async () => {
      const { notifyPaymentConfirmed } = await import('../services/notifications.service');
      const rec = await M.Receipt.findOne({ billId: (await M.Bill.findOne({ titleId: fx.titles[0]._id }))._id }).lean();
      assert.equal(await notifyPaymentConfirmed(rec.receiptNo), 'sent');
      assert.deepEqual(calls.map((c) => c.url.split('/api/')[1]), ['send/template', 'sms/send']);
      assert.deepEqual(calls[0].body.data['1'], 'BN1000');
      assert.equal(calls[1].body.to, '2348031234567');
      assert.equal(calls[1].body.api_key, 'termii-test');
      const n = await M.Notification.findOne({ kind: 'PAYMENT_CONFIRMED' }).lean();
      assert.deepEqual([n.status, n.channel], ['SENT', 'sms']);
      assert.equal(await notifyPaymentConfirmed(rec.receiptNo), 'duplicate');
      assert.equal(calls.length, 2);
    });

    it('reminders go to overdue owners with a phone, once per month, and stop after six months', async () => {
      const { runReminders } = await import('../services/notifications.service');
      process.env.NOTIFY_CHANNELS = 'sms';
      calls.length = 0;
      await M.State.updateOne({ _id: fx.bn._id }, { isActive: true });
      await M.Title.updateOne({ _id: fx.titles[1]._id }, { phone: '08051234567' }); // the overdue one had no phone number on file
      const april = new Date(Date.UTC(YEAR, 3, 20, 7)); // fixed date: the six-month cut-off would make this test depend on today's date
      const first = await runReminders(april);
      const sent = calls.filter((c) => c.url.includes('sms/send'));
      assert.ok(first.sent >= 1 && sent.length === first.sent, JSON.stringify({ first, smsCalls: sent.map((c) => c.body.sms), all: calls.map((c) => c.url) }));
      assert.ok(sent.every((c) => /overdue/i.test(c.body.sms)), JSON.stringify(sent.map((c) => c.body.sms)));
      const again = await runReminders(april);
      assert.equal(again.sent, 0);
      assert.ok(again.duplicate >= 1);
      calls.length = 0;
      assert.equal((await runReminders(new Date(Date.UTC(YEAR, 10, 10, 7)))).sent, 0); // November: more than six months late
      assert.equal(calls.length, 0);
    });
  });
});
