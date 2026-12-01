import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { authTenant } from '../middleware/tenant';
import { AuditLog } from '../models/AuditLog';
import { Lga } from '../models/Lga';
import { State } from '../models/State';
import { AppError, asyncHandler } from '../utils/http';

const router = Router();
router.use(requireAuth, requireRole('SUPER_ADMIN', 'STATE_ADMIN', 'OFFICER'), authTenant);

const rateSchema = z.object({
  landUse: z.string().trim().min(1).transform((s) => s.toUpperCase()),
  lgaId: z.string().refine((v) => Types.ObjectId.isValid(v)).optional(), // omit = state-wide rate
  ratePerSqmNaira: z.number().nonnegative(),
  minimumNaira: z.number().nonnegative().default(0),
});

// Ground-rent rate card, in naira for people (stored as kobo). Used when the GIS has no rent field.
router.get('/rent-rates', asyncHandler(async (req, res) => {
  const state = await State.findById(req.stateId).lean();
  if (!state) throw new AppError(404, 'State not found');
  const lgas = new Map((await Lga.find({ stateId: req.stateId }).lean()).map((l) => [String(l._id), l.name]));
  res.json(((state.config as any)?.rentRates ?? []).map((r: any) => ({
    landUse: r.landUse, lgaId: r.lgaId ? String(r.lgaId) : null, lga: r.lgaId ? lgas.get(String(r.lgaId)) : null,
    ratePerSqmNaira: r.ratePerSqmKobo / 100, minimumNaira: (r.minimumKobo ?? 0) / 100,
  })));
}));

router.put('/rent-rates', requireRole('SUPER_ADMIN', 'STATE_ADMIN'), asyncHandler(async (req, res) => {
  const { rates } = z.object({ rates: z.array(rateSchema).max(200) }).parse(req.body);
  const state = await State.findById(req.stateId).lean();
  if (!state) throw new AppError(404, 'State not found');
  const allowed = new Set(((state.config as any)?.landUses ?? []).map((u: string) => u.toUpperCase()));
  const stateLgas = new Set((await Lga.find({ stateId: req.stateId }).select('_id').lean()).map((l) => String(l._id)));
  const seen = new Set<string>();
  for (const r of rates) {
    if (!allowed.has(r.landUse)) throw new AppError(400, `Unknown land use ${r.landUse}`);
    if (r.lgaId && !stateLgas.has(r.lgaId)) throw new AppError(400, 'lgaId does not belong to this state');
    const k = `${r.landUse}|${r.lgaId ?? ''}`;
    if (seen.has(k)) throw new AppError(400, `Duplicate rate for ${r.landUse}${r.lgaId ? ' in that LGA' : ''}`);
    seen.add(k);
  }
  await State.updateOne({ _id: req.stateId }, { $set: { 'config.rentRates': rates.map((r) => ({
    landUse: r.landUse, lgaId: r.lgaId ? new Types.ObjectId(r.lgaId) : undefined,
    ratePerSqmKobo: Math.round(r.ratePerSqmNaira * 100), minimumKobo: Math.round(r.minimumNaira * 100),
  })) } });
  res.json({ saved: rates.length });
}));

// ---------- state settings: go live, due date, penalty, fee ----------
const stateSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  isActive: z.boolean().optional(),
  penaltyRatePercent: z.number().min(0).max(100).optional(),
  dueMonth: z.number().int().min(1).max(12).optional(),
  dueDay: z.number().int().min(1).max(31).optional(),
  feeKind: z.enum(['FLAT', 'PERCENT']).optional(),
  feeValue: z.number().min(0).max(100_000).optional(), // FLAT: naira. PERCENT: percent of rent + penalty
  landUses: z.array(z.string().trim().toUpperCase().regex(/^[A-Z][A-Z _-]{1,29}$/, 'Land uses are short names such as RESIDENTIAL')).min(1).max(20).optional(),
});

router.get('/state', asyncHandler(async (req, res) => {
  const st = await State.findById(req.stateId).lean();
  if (!st) throw new AppError(404, 'State not found');
  const c: any = st.config ?? {};
  res.json({
    code: st.code, name: st.name, displayName: st.branding?.displayName ?? st.name, isActive: st.isActive,
    penaltyRatePercent: c.penaltyRatePercent ?? 10, dueMonth: c.dueMonth ?? 3, dueDay: c.dueDay ?? 31,
    feeKind: c.convenienceFee?.kind ?? 'FLAT', feeValue: c.convenienceFee?.kind === 'PERCENT' ? c.convenienceFee.value : (c.convenienceFee?.value ?? 0) / 100,
    landUses: c.landUses ?? [],
  });
}));

// Super admin only. Changes apply to FUTURE bills and payments: bills already issued keep their due date and amount.
router.put('/state', requireRole('SUPER_ADMIN'), asyncHandler(async (req, res) => {
  const b = stateSchema.parse(req.body);
  const set: Record<string, unknown> = {};
  if (b.displayName !== undefined) set['branding.displayName'] = b.displayName;
  if (b.isActive !== undefined) set.isActive = b.isActive;
  if (b.penaltyRatePercent !== undefined) set['config.penaltyRatePercent'] = b.penaltyRatePercent;
  if (b.dueMonth !== undefined) set['config.dueMonth'] = b.dueMonth;
  if (b.dueDay !== undefined) set['config.dueDay'] = b.dueDay;
  if (b.feeKind !== undefined) set['config.convenienceFee.kind'] = b.feeKind;
  if (b.feeValue !== undefined) {
    const kind = b.feeKind ?? ((await State.findById(req.stateId).lean())?.config as any)?.convenienceFee?.kind ?? 'FLAT';
    set['config.convenienceFee.value'] = kind === 'PERCENT' ? b.feeValue : Math.round(b.feeValue * 100);
  }
  if (b.landUses) set['config.landUses'] = [...new Set(b.landUses)];
  if (!Object.keys(set).length) throw new AppError(400, 'Nothing to update');
  const r = await State.updateOne({ _id: req.stateId }, { $set: set });
  if (!r.matchedCount) throw new AppError(404, 'State not found');
  await AuditLog.create({ stateId: req.stateId, userId: req.user!.id, action: 'STATE_SETTINGS_CHANGED', entity: 'State', entityId: String(req.stateId), meta: { fields: Object.keys(set), isActive: b.isActive } });
  res.json({ saved: true });
}));

// ---------- payment settings: which provider collects, and where the state's money lands ----------
const mask = (acct?: string | null) => (acct ? `******${acct.slice(-4)}` : null);

router.get('/payment', asyncHandler(async (req, res) => {
  const st = await State.findById(req.stateId).lean();
  if (!st) throw new AppError(404, 'State not found');
  res.json({
    paymentProvider: st.paymentProvider ?? 'paystack',
    tsaBank: st.tsaBank ?? null, tsaBankCode: st.tsaBankCode ?? null, tsaAccountMasked: mask(st.tsaAccount),
    paystackSubaccountSet: !!st.paystackSubaccountCode,
    // whether the platform itself has credentials for each provider (never the credentials)
    available: { paystack: !!process.env.PAYSTACK_SECRET, remita: !!(process.env.REMITA_MERCHANT_ID && process.env.REMITA_SERVICE_TYPE_ID && process.env.REMITA_API_KEY) },
  });
}));

const paymentSchema = z.object({
  paymentProvider: z.enum(['paystack', 'remita']),
  tsaBank: z.string().trim().max(80).optional(),
  tsaBankCode: z.string().trim().regex(/^\d{3,6}$/, 'Bank code is 3 to 6 digits').optional(),
  tsaAccount: z.string().trim().regex(/^\d{10}$/, 'Account number must be 10 digits').optional(),
  paystackSubaccountCode: z.string().trim().max(60).optional(),
});

// Super admin only: changing these changes where citizens' money is paid.
router.put('/payment', requireRole('SUPER_ADMIN'), asyncHandler(async (req, res) => {
  const b = paymentSchema.parse(req.body);
  const set: Record<string, unknown> = { paymentProvider: b.paymentProvider };
  for (const k of ['tsaBank', 'tsaBankCode', 'tsaAccount', 'paystackSubaccountCode'] as const) if (b[k] !== undefined) set[k] = b[k];
  const st = await State.findById(req.stateId).lean();
  if (!st) throw new AppError(404, 'State not found');
  if (b.paymentProvider === 'remita' && !((b.tsaAccount ?? st.tsaAccount) && (b.tsaBankCode ?? st.tsaBankCode))) {
    throw new AppError(400, 'Remita split payments need the TSA account number and bank code.');
  }
  await State.updateOne({ _id: req.stateId }, { $set: set });
  await AuditLog.create({
    stateId: req.stateId, userId: req.user!.id, action: 'PAYMENT_SETTINGS_CHANGED', entity: 'State', entityId: String(req.stateId),
    meta: { fields: Object.keys(set), provider: b.paymentProvider, tsaAccount: b.tsaAccount ? mask(b.tsaAccount) : undefined },
  });
  res.json({ saved: true });
}));

export default router;
