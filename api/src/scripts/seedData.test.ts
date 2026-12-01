import assert from 'node:assert/strict';
import { test } from 'node:test';
import data from '../data/ng-states-lgas.json';
import { buildTitles, makeRng, planPayment } from './seedData';

const EXPECTED: Record<string, number> = {
  Benue: 23, Nasarawa: 13, Enugu: 17, Plateau: 17, 'Cross River': 18, Rivers: 23,
};

test('reference data: 36 states + FCT, 774 LGAs, unique codes', () => {
  assert.equal(data.states.length, 37);
  assert.equal(data.states.reduce((n, s) => n + s.lgas.length, 0), 774);
  assert.equal(new Set(data.states.map((s) => s.code)).size, 37);
  for (const s of data.states) assert.equal(new Set(s.lgas).size, s.lgas.length, `${s.name} has duplicate LGAs`);
});

test('demo states have the right codes and LGA counts', () => {
  for (const [name, count] of Object.entries(EXPECTED)) {
    const s = data.states.find((x) => x.name === name)!;
    assert.equal(s.lgas.length, count, name);
  }
  const codes = Object.fromEntries(data.states.map((s) => [s.name, s.code]));
  assert.deepEqual(
    ['Benue', 'Nasarawa', 'Enugu', 'Plateau', 'Cross River', 'Rivers'].map((n) => codes[n]),
    ['BN', 'NS', 'EN', 'PL', 'CR', 'RV'],
  );
  assert.ok(data.states.find((s) => s.name === 'Benue')!.lgas.includes('Makurdi'));
  assert.ok(data.states.find((s) => s.name === 'Nasarawa')!.lgas.includes('Lafia'));
});

test('title generator is deterministic and well-formed', () => {
  const a = buildTitles(makeRng(1), { stateCode: 'BN', zone: 'North Central', count: 50, startSeq: 1000 });
  const b = buildTitles(makeRng(1), { stateCode: 'BN', zone: 'North Central', count: 50, startSeq: 1000 });
  assert.deepEqual(a, b);
  assert.equal(a[0].fileNo, 'BN1000');
  assert.equal(new Set(a.map((t) => t.fileNo)).size, 50);
  assert.ok(a.every((t) => /^0\d{10}$/.test(t.phone) && t.annualRentKobo > 0 && t.annualRentKobo % 50_000 === 0));
});

test('payment plan: within the year, penalty only after the due date', () => {
  const rng = makeRng(7);
  const now = new Date('2026-11-08T12:00:00Z');
  const due = new Date('2026-03-31T23:59:59Z');
  const cfg = { penaltyRatePercent: 10, dueMonth: 3, dueDay: 31, convenienceFee: { kind: 'FLAT' as const, value: 10000 } };
  let paid = 0, late = 0;
  for (let i = 0; i < 2000; i++) {
    const p = planPayment(rng, { baseKobo: 2_500_000, dueDate: due, year: 2026, now, paidRate: 0.6, cfg });
    if (!p) continue;
    paid++;
    assert.ok(p.paidAt >= new Date('2026-01-05T00:00:00Z') && p.paidAt <= now);
    if (p.paidAt <= due) assert.equal(p.penaltyKobo, 0); else { late++; assert.ok(p.penaltyKobo > 0); }
    assert.equal(p.feeKobo, 10000);
  }
  assert.ok(paid > 1100 && paid < 1300, `paid=${paid}`);
  assert.ok(late > 0);
});

import { seedGuard, hostOf } from './seedData';
const guard = (o: Partial<Parameters<typeof seedGuard>[0]>) => seedGuard({ uri: 'mongodb://127.0.0.1:27017/slirms', argv: [], ...o });

test('seed: hosts are read from every kind of MongoDB address', () => {
  assert.equal(hostOf('mongodb://127.0.0.1:27017/x'), '127.0.0.1');
  assert.equal(hostOf('mongodb://localhost/x'), 'localhost');
  assert.equal(hostOf('mongodb+srv://user:p%40ss@cluster0.abcde.mongodb.net/slirms?retryWrites=true'), 'cluster0.abcde.mongodb.net');
  assert.equal(hostOf('mongodb://u:p@h1.example.com:27017,h2.example.com:27017/db?replicaSet=rs0'), 'h1.example.com');
});

test('seed: a local database may use the default demo password; a remote one may not, and must be confirmed', () => {
  assert.deepEqual(guard({}), { ok: true, remote: false, referenceOnly: false, password: 'ChangeMe123!' });
  const atlas = 'mongodb+srv://u:p@cluster0.abcde.mongodb.net/slirms';
  assert.match((guard({ uri: atlas }) as any).message, /--wipe-remote/); // erasing a remote database needs saying so
  assert.match((guard({ uri: atlas, argv: ['--wipe-remote'] }) as any).message, /SEED_PASSWORD/);
  assert.match((guard({ uri: atlas, argv: ['--wipe-remote'], seedPassword: 'ChangeMe123!' }) as any).message, /not acceptable/);
  assert.match((guard({ uri: atlas, argv: ['--wipe-remote'], seedPassword: 'short1' }) as any).message, /not acceptable/);
  assert.deepEqual(guard({ uri: atlas, argv: ['--wipe-remote'], seedPassword: 'River-stone-482' }), { ok: true, remote: true, referenceOnly: false, password: 'River-stone-482' });
});

test('seed: reference-only needs no password; production is refused without --force', () => {
  const atlas = 'mongodb+srv://u:p@cluster0.abcde.mongodb.net/slirms';
  assert.deepEqual(guard({ uri: atlas, argv: ['--wipe-remote', '--reference-only'] }), { ok: true, remote: true, referenceOnly: true });
  assert.match((guard({ nodeEnv: 'production' }) as any).message, /NODE_ENV=production/);
  assert.equal(guard({ nodeEnv: 'production', argv: ['--force'] }).ok, true);
});
