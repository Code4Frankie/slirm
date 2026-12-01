// Seeds: all 36 states + FCT with their 774 LGAs (reference data, inactive), and demo data
// (titles, bills, payments, receipts, staff logins) for the DEMO_STATES only.
//   npm run seed            then (optional) npm run job:bills
// WARNING: wipes every collection. Safety rules (seedGuard): refuses NODE_ENV=production without --force; refuses a non-local
// database without --wipe-remote; never uses the public demo password on a remote database (set SEED_PASSWORD).
//   --reference-only  all states and LGAs, no demo data and no accounts (for a real deployment)
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mongoose, { Types } from 'mongoose';
import { connectDb } from '../config/db';
import data from '../data/ng-states-lgas.json';
import { AuditLog } from '../models/AuditLog';
import { Bill } from '../models/Bill';
import { Lga } from '../models/Lga';
import { Payment } from '../models/Payment';
import { Receipt } from '../models/Receipt';
import { State } from '../models/State';
import { Title } from '../models/Title';
import { User } from '../models/User';
import { fileNoKey } from '../utils/fileNo';
import { generateBillsForState } from '../services/billGeneration.service';
import { buildTitles, DEMO_DEFAULT_PASSWORD, makeRng, planPayment, seedGuard, titlesForLga } from './seedData';

export const DEMO_STATES = ['BN', 'NS', 'EN', 'PL', 'CR', 'RV'];
const PILOT_LGAS = new Set(['makurdi', 'lafia']);
// Demo ground-rent card (used when a GIS import has no rent field). Per sqm, in kobo.
const DEMO_RENT_RATES = [
  { landUse: 'RESIDENTIAL', ratePerSqmKobo: 4_000, minimumKobo: 500_000 },
  { landUse: 'COMMERCIAL', ratePerSqmKobo: 12_000, minimumKobo: 3_000_000 },
  { landUse: 'INDUSTRIAL', ratePerSqmKobo: 20_000, minimumKobo: 10_000_000 },
  { landUse: 'AGRICULTURAL', ratePerSqmKobo: 1_000, minimumKobo: 500_000 },
  { landUse: 'INSTITUTIONAL', ratePerSqmKobo: 2_000, minimumKobo: 500_000 },
];
const FEE_KOBO = 10_000; // N100 flat convenience fee in the demo
const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function run() {
  const plan = seedGuard({ uri: process.env.MONGO_URI ?? '', nodeEnv: process.env.NODE_ENV, argv: process.argv, seedPassword: process.env.SEED_PASSWORD });
  if (!plan.ok) throw new Error(plan.message);
  await connectDb();
  await Promise.all([
    State.deleteMany({}), Lga.deleteMany({}), Title.deleteMany({}), Bill.deleteMany({}),
    Payment.deleteMany({}), Receipt.deleteMany({}), User.deleteMany({}), AuditLog.deleteMany({}),
  ]);

  const now = new Date();
  const thisYear = now.getUTCFullYear();
  const hash = await bcrypt.hash(plan.referenceOnly ? crypto.randomUUID() : plan.password!, 10);
  const rng = makeRng(20261108);

  // ---- reference data: every state and LGA ----
  const states = await State.insertMany(
    data.states.map((s) => ({
      name: s.name,
      code: s.code,
      zone: s.zone,
      isActive: !plan.referenceOnly && DEMO_STATES.includes(s.code), // a real deployment starts with no state live until one is onboarded
      branding: { displayName: `${s.name} (Demo)` },
      config: { convenienceFee: { kind: 'FLAT', value: FEE_KOBO }, rentRates: DEMO_RENT_RATES },
    })),
  );
  const stateByCode = new Map(states.map((s) => [s.code, s]));
  const lgaDocs = data.states.flatMap((s) => s.lgas.map((name) => ({ stateId: stateByCode.get(s.code)!._id, name })));
  const lgas = await Lga.insertMany(lgaDocs);
  console.log(`Reference data: ${states.length} states, ${lgas.length} LGAs`);

  if (plan.referenceOnly) {
    console.log('Reference data only: no demo data and no accounts. Create the first admin with: npm run create-admin -- you@example.org "Your Name"');
    await mongoose.disconnect();
    return;
  }
  await User.create({ name: 'Platform Admin', email: 'super@slirms.test', passwordHash: hash, role: 'SUPER_ADMIN' });

  // ---- demo data ----
  for (const code of DEMO_STATES) {
    const state = stateByCode.get(code)!;
    const meta = data.states.find((s) => s.code === code)!;
    const stateLgas = lgas.filter((l) => String(l.stateId) === String(state._id));

    let seq = 1000;
    const titleDocs: any[] = [];
    for (const lga of stateLgas) {
      const n = titlesForLga(rng, PILOT_LGAS.has(lga.name.toLowerCase()));
      for (const t of buildTitles(rng, { stateCode: code, zone: meta.zone, count: n, startSeq: seq })) {
        titleDocs.push({ stateId: state._id, lgaId: lga._id, ...t, fileNoKey: fileNoKey(t.fileNo), source: 'MANUAL', rentSource: 'FILE' });
      }
      seq += n;
    }
    for (const part of chunk(titleDocs, 1000)) await Title.insertMany(part);

    const pilot = stateLgas.find((l) => PILOT_LGAS.has(l.name.toLowerCase())) ?? stateLgas[0];
    await User.create([
      { name: `${meta.name} Admin`, email: `admin.${code.toLowerCase()}@slirms.test`, passwordHash: hash, role: 'STATE_ADMIN', stateId: state._id },
      { name: `${pilot.name} Officer`, email: `officer.${code.toLowerCase()}@slirms.test`, passwordHash: hash, role: 'OFFICER', stateId: state._id, lgaId: pilot._id },
    ]);

    // last year (mostly collected) and this year (collection in progress)
    for (const [year, paidRate] of [[thisYear - 1, 0.85], [thisYear, 0.62]] as const) {
      await generateBillsForState(state, year);
      const bills = await Bill.find({ stateId: state._id, year }).lean();
      const cfg = (state.config as any) ?? {};
      const payments: any[] = [], receipts: any[] = [], billOps: any[] = [];
      let n = 0;
      for (const b of bills) {
        const plan = planPayment(rng, { baseKobo: b.baseAmountKobo, dueDate: b.dueDate, year, now, paidRate, cfg });
        if (!plan) continue;
        const paymentId = new Types.ObjectId();
        payments.push({
          _id: paymentId, stateId: state._id, billId: b._id, reference: `SEED-${crypto.randomUUID()}`,
          amountPaidKobo: b.baseAmountKobo + plan.penaltyKobo + plan.feeKobo,
          rentPortionKobo: b.baseAmountKobo + plan.penaltyKobo, penaltyKobo: plan.penaltyKobo,
          convenienceFeeKobo: plan.feeKobo, status: 'SUCCESS', paidAt: plan.paidAt,
        });
        const receiptNo = `SLR-${code}-${year}-${String(++n).padStart(6, '0')}`;
        receipts.push({ stateId: state._id, billId: b._id, paymentId, receiptNo, qrCodeUrl: `/r/${receiptNo}`, issuedAt: plan.paidAt });
        billOps.push({ updateOne: { filter: { _id: b._id }, update: { $set: { status: 'PAID', penaltyKobo: plan.penaltyKobo, paidAt: plan.paidAt } } } });
      }
      for (const p of chunk(payments, 1000)) await Payment.insertMany(p);
      for (const r of chunk(receipts, 1000)) await Receipt.insertMany(r);
      for (const o of chunk(billOps, 1000)) await Bill.bulkWrite(o);
      console.log(`[${code}] ${year}: ${bills.length} bills, ${payments.length} paid`);
    }
    console.log(`[${code}] ${stateLgas.length} LGAs, ${titleDocs.length} titles`);
  }
  console.log(`\nLogins (${plan.password === DEMO_DEFAULT_PASSWORD ? 'password ' + plan.password : 'the SEED_PASSWORD you set'}): super@slirms.test, admin.<code>@slirms.test, officer.<code>@slirms.test`);
  console.log(`Demo state codes: ${DEMO_STATES.join(', ')}`);
  await mongoose.disconnect();
}

run().catch((e) => { console.error(e); process.exit(1); });
