import bcrypt from 'bcryptjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const enabled = !!process.env.TEST_MONGO_URI;
export const PASSWORD = 'TestPass-482x';
export const YEAR = new Date().getUTCFullYear();
export const sample = (n: string) => fileURLToPath(new URL(`../../samples/${n}`, import.meta.url));
export { path };

/** Boots the real app against a throwaway database. Env must be set before the app is imported (it validates it on load). */
export async function boot(dbName: string) {
  Object.assign(process.env, {
    MONGO_URI: `${process.env.TEST_MONGO_URI}/${dbName}`,
    JWT_SECRET: 'integration-test-secret-1234', PAYSTACK_SECRET: 'sk_test_integration',
    SECRETS_KEY: Buffer.alloc(32, 3).toString('base64'), GIS_ALLOW_PRIVATE: 'true',
    CLIENT_URL: 'http://client.test', VERIFY_BASE_URL: 'http://client.test/r',
    RATE_LIMIT_PER_MIN: '1000000', STATUS_CHECK_INTERVAL_MS: '0',
  });
  delete process.env.TERMII_KEY; delete process.env.NOTIFY_CHANNELS;
  const mongoose = (await import('mongoose')).default;
  const { connectDb } = await import('../config/db');
  await connectDb();
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init())); // build indexes (unique constraints matter in these tests)
  const { app } = await import('../app');
  return { app, mongoose };
}

/** Two states (to prove tenants cannot see each other), a handful of titles and bills, and one user of each kind. */
export async function seedBasics() {
  const { State } = await import('../models/State');
  const { Lga } = await import('../models/Lga');
  const { Title } = await import('../models/Title');
  const { Bill } = await import('../models/Bill');
  const { User } = await import('../models/User');
  const { dueDateFor } = await import('../utils/penalty');

  const rentRates = [
    { landUse: 'RESIDENTIAL', ratePerSqmKobo: 4_000, minimumKobo: 500_000 }, { landUse: 'COMMERCIAL', ratePerSqmKobo: 12_000, minimumKobo: 3_000_000 },
    { landUse: 'INDUSTRIAL', ratePerSqmKobo: 20_000, minimumKobo: 10_000_000 }, { landUse: 'AGRICULTURAL', ratePerSqmKobo: 1_000, minimumKobo: 500_000 },
  ];
  const config = { convenienceFee: { kind: 'FLAT', value: 10_000 }, rentRates };
  const bn = await State.create({ name: 'Benue', code: 'BN', zone: 'North Central', branding: { displayName: 'Benue State (Demo)' }, config });
  const ns = await State.create({ name: 'Nasarawa', code: 'NS', zone: 'North Central', config, isActive: true });
  const [makurdi, gboko] = await Lga.insertMany([{ stateId: bn._id, name: 'Makurdi' }, { stateId: bn._id, name: 'Gboko' }]);
  const [lafia] = await Lga.insertMany([{ stateId: ns._id, name: 'Lafia' }]);

  const mk = (stateId: any, lgaId: any, fileNo: string, over: Record<string, unknown> = {}) => ({
    stateId, lgaId, fileNo, fileNoKey: fileNo.toUpperCase().replace(/[^A-Z0-9]/g, ''), ownerName: 'Terkimbi Iorfa', phone: '08031234567',
    landUse: 'RESIDENTIAL', plotSizeSqm: 600, annualRentKobo: 2_500_000, rentSource: 'FILE', status: 'ACTIVE', source: 'MANUAL', ...over,
  });
  const titles = await Title.insertMany([
    mk(bn._id, makurdi._id, 'BN1000'),
    mk(bn._id, makurdi._id, 'BN/MK/1001', { ownerName: 'Grace Adamu', phone: undefined }),
    mk(bn._id, gboko._id, 'BN1002', { annualRentKobo: 0, rentSource: undefined, status: 'NEEDS_REVIEW', reviewFlags: ['NO_RENT'], ownerName: '' }),
    mk(ns._id, lafia._id, 'NS1000'),
  ]);
  const dueDate = dueDateFor(YEAR, bn.config as any);
  await Bill.insertMany([titles[0], titles[1]].map((t) => ({ stateId: bn._id, titleId: t._id, lgaId: t.lgaId, year: YEAR, baseAmountKobo: 2_500_000, dueDate, status: 'UNPAID' })));
  await Bill.create({ stateId: ns._id, titleId: titles[3]._id, lgaId: lafia._id, year: YEAR, baseAmountKobo: 2_500_000, dueDate, status: 'UNPAID' });

  const passwordHash = bcrypt.hashSync(PASSWORD, 4);
  const u = (name: string, email: string, role: string, extra: Record<string, unknown> = {}) => ({ name, email, role, passwordHash, ...extra });
  await User.insertMany([
    u('Super', 'super@t.test', 'SUPER_ADMIN'),
    u('BN Admin', 'admin.bn@t.test', 'STATE_ADMIN', { stateId: bn._id }),
    u('BN Officer', 'officer.bn@t.test', 'OFFICER', { stateId: bn._id, lgaId: makurdi._id }),
    u('NS Admin', 'admin.ns@t.test', 'STATE_ADMIN', { stateId: ns._id }),
  ]);
  return { bn, ns, makurdi, gboko, lafia, titles, dueDate };
}
