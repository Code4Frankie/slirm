// Pure, deterministic generators for demo data (no DB access) so they can be unit-tested.
import { passwordProblem } from '../utils/password';
import { calculateConvenienceFeeKobo, calculatePenaltyKobo, StateBillingConfig } from '../utils/penalty';

export function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export type Rng = () => number;
const pick = <T,>(rng: Rng, a: readonly T[]) => a[Math.floor(rng() * a.length)];
const int = (rng: Rng, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));

const NAMES = {
  northCentral: {
    first: ['Terkimbi', 'Aondona', 'Ngunan', 'Hembadoon', 'Terhemba', 'Ochai', 'Ojonugwa', 'Danladi', 'Musa', 'Ibrahim', 'Aisha', 'Sarah', 'Grace', 'Joseph', 'Emmanuel', 'Blessing', 'Peter', 'Mary', 'Ene', 'Dauda'],
    last: ['Iorfa', 'Tyokumbur', 'Akaa', 'Ityav', 'Agber', 'Tor', 'Ogbu', 'Adamu', 'Garba', 'Audu', 'Ede', 'Yusuf', 'Ankeli', 'Dalyop', 'Gyang', 'Pam', 'Jang'],
  },
  southEast: {
    first: ['Chukwuemeka', 'Ngozi', 'Obinna', 'Chioma', 'Ifeanyi', 'Nneka', 'Emeka', 'Adaeze', 'Uchenna', 'Ugochukwu', 'Amaka', 'Kelechi'],
    last: ['Okafor', 'Nwosu', 'Eze', 'Okeke', 'Ugwu', 'Nnamani', 'Onyeama', 'Agu', 'Ani', 'Nwankwo', 'Asogwa'],
  },
  southSouth: {
    first: ['Ekpenyong', 'Edet', 'Ima', 'Etim', 'Ibiere', 'Tamuno', 'Ebiere', 'Chidi', 'Ibifuro', 'Nkoyo', 'Okon', 'Inyene'],
    last: ['Bassey', 'Asuquo', 'Effiong', 'Ekanem', 'Okoro', 'Amadi', 'Briggs', 'Horsfall', 'Ofem', 'Eyo', 'Duke', 'Etim'],
  },
};
const POOL_BY_ZONE: Record<string, keyof typeof NAMES> = {
  'North Central': 'northCentral', 'South East': 'southEast', 'South South': 'southSouth',
};

const LAND_USES = [
  { use: 'RESIDENTIAL', weight: 60, minNaira: 5_000, maxNaira: 40_000 },
  { use: 'COMMERCIAL', weight: 25, minNaira: 30_000, maxNaira: 250_000 },
  { use: 'INDUSTRIAL', weight: 5, minNaira: 100_000, maxNaira: 600_000 },
  { use: 'AGRICULTURAL', weight: 10, minNaira: 5_000, maxNaira: 50_000 },
];

export interface DemoTitle {
  fileNo: string; ownerName: string; phone: string; landUse: string; plotSizeSqm: number; annualRentKobo: number;
}

export function buildTitles(rng: Rng, o: { stateCode: string; zone: string; count: number; startSeq: number }): DemoTitle[] {
  const pool = NAMES[POOL_BY_ZONE[o.zone] ?? 'northCentral'];
  return Array.from({ length: o.count }, (_, i) => {
    let r = rng() * 100;
    const lu = LAND_USES.find((l) => (r -= l.weight) < 0) ?? LAND_USES[0];
    const naira = Math.round(int(rng, lu.minNaira, lu.maxNaira) / 500) * 500; // round to N500
    return {
      fileNo: `${o.stateCode}${o.startSeq + i}`,
      ownerName: `${pick(rng, pool.first)} ${pick(rng, pool.last)}`,
      phone: `0${pick(rng, ['803', '805', '806', '810', '813', '703', '706', '902'])}${int(rng, 1_000_000, 9_999_999)}`,
      landUse: lu.use,
      plotSizeSqm: int(rng, 300, 2000),
      annualRentKobo: naira * 100,
    };
  });
}

/** Titles per LGA: pilot LGAs get a rich dataset, others a light one. */
export const titlesForLga = (rng: Rng, isPilot: boolean) => (isPilot ? 150 : int(rng, 10, 40));

export interface PaymentPlan { paidAt: Date; penaltyKobo: number; feeKobo: number }

/** Decide whether a bill was paid in the demo, and when. ~55% of payers pay by the due date. */
export function planPayment(
  rng: Rng,
  o: { baseKobo: number; dueDate: Date; year: number; now: Date; paidRate: number; cfg: StateBillingConfig },
): PaymentPlan | null {
  if (rng() >= o.paidRate) return null;
  const start = Date.UTC(o.year, 0, 5, 8);
  const yearEnd = Date.UTC(o.year, 11, 31, 20);
  const end = Math.min(o.now.getTime(), yearEnd);
  const due = Math.min(o.dueDate.getTime(), end);
  const t = rng() < 0.55 ? start + rng() * (due - start) : due + rng() * (end - due);
  const paidAt = new Date(Math.floor(t));
  const penaltyKobo = calculatePenaltyKobo(o.baseKobo, o.dueDate, o.cfg.penaltyRatePercent, paidAt);
  return { paidAt, penaltyKobo, feeKobo: calculateConvenienceFeeKobo(o.cfg, o.baseKobo + penaltyKobo) };
}

// ---------- safety rules for the seed script (wipes the database) ----------
export const DEMO_DEFAULT_PASSWORD = 'ChangeMe123!'; // public in the README: only ever acceptable on a local database

export function hostOf(uri: string): string {
  return uri.replace(/^mongodb(\+srv)?:\/\//, '').replace(/^[^@/]*@/, '').split(/[/?]/)[0].split(',')[0].replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
}
export const isLocalHost = (h: string) => ['localhost', '127.0.0.1', '::1'].includes(h);

export type SeedPlan =
  | { ok: true; remote: boolean; referenceOnly: boolean; password?: string }
  | { ok: false; message: string };

/** Decides whether the seed may run, and with which password. It never uses the public demo password on a remote database. */
export function seedGuard(o: { uri: string; nodeEnv?: string; argv: string[]; seedPassword?: string }): SeedPlan {
  const referenceOnly = o.argv.includes('--reference-only');
  const host = hostOf(o.uri);
  const remote = !isLocalHost(host);
  if (o.nodeEnv === 'production' && !o.argv.includes('--force')) return { ok: false, message: 'Refusing to wipe a database with NODE_ENV=production. Pass --force if you really mean it.' };
  if (remote && !o.argv.includes('--wipe-remote')) {
    return { ok: false, message: `This erases EVERY collection in the database at "${host}". If that is what you want, add --wipe-remote.` };
  }
  if (referenceOnly) return { ok: true, remote, referenceOnly };
  if (o.seedPassword) {
    const problem = passwordProblem(o.seedPassword);
    if (problem || o.seedPassword === DEMO_DEFAULT_PASSWORD) return { ok: false, message: `SEED_PASSWORD is not acceptable: ${problem ?? 'it is the public default'}` };
    return { ok: true, remote, referenceOnly, password: o.seedPassword };
  }
  if (remote) return { ok: false, message: 'Set SEED_PASSWORD (10+ characters, letters and numbers) so the demo accounts on a remote database are not left with the public default password. Or use --reference-only for states and LGAs without demo data.' };
  return { ok: true, remote, referenceOnly, password: DEMO_DEFAULT_PASSWORD };
}
