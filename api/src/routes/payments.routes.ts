import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { authTenant, publicTenant } from '../middleware/tenant';
import { Title } from '../models/Title';
import { Lga } from '../models/Lga';
import { Bill } from '../models/Bill';
import { Payment } from '../models/Payment';
import { Receipt } from '../models/Receipt';
import { State } from '../models/State';
import { finalizePayment } from '../services/paymentFinalizer';
import { getProvider } from '../services/payments';
import { billSummary } from '../services/billing.service';
import { env } from '../config/env';
import { calculateConvenienceFeeKobo } from '../utils/penalty';
import { AppError, asyncHandler } from '../utils/http';

const router = Router();
const schema = z.object({ billId: z.string().length(24), email: z.string().email().optional() });

router.post(
  '/initialize',
  publicTenant,
  asyncHandler(async (req, res) => {
    const { billId, email } = schema.parse(req.body);
    const bill = await Bill.findOne({ _id: billId, stateId: req.stateId });
    if (!bill) throw new AppError(404, 'Bill not found');
    if (bill.status === 'PAID') throw new AppError(409, 'Bill already paid');

    const state = await State.findById(req.stateId).lean();
    if (!state) throw new AppError(404, 'State not found');
    const cfg = state.config as any;
    const providerName = state.paymentProvider === 'remita' ? 'remita' : 'paystack';
    const provider = getProvider(providerName);
    const title = await Title.findById(bill.titleId).select('ownerName phone fileNo').lean();

    const s = billSummary(bill, cfg.penaltyRatePercent ?? 10);
    const fee = calculateConvenienceFeeKobo(cfg, s.totalKobo);
    const total = s.totalKobo + fee;
    const reference = providerName === 'remita' ? `SLIRMS${crypto.randomUUID().replace(/-/g, '')}` : `SLIRMS-${crypto.randomUUID()}`;

    await Payment.create({
      stateId: req.stateId, billId: bill._id, reference, provider: providerName,
      amountPaidKobo: total, rentPortionKobo: s.totalKobo, penaltyKobo: s.penaltyKobo, convenienceFeeKobo: fee,
    });

    try {
      const callback = providerName === 'remita' ? `${env.CLIENT_URL.split(',')[0].trim()}/payment/callback?reference=${reference}` : `${env.CLIENT_URL.split(',')[0].trim()}/payment/callback`;
      const init = await provider.initialize({
        email: email ?? `payer+${reference}@slirms.app`,
        amountKobo: total, reference, callbackUrl: callback,
        payerName: title?.ownerName || undefined, payerPhone: title?.phone || undefined,
        description: `${bill.year} land rent, ${title?.fileNo ?? ''}`.trim(),
        metadata: { billId, stateCode: state.code },
        subaccount: state.paystackSubaccountCode || undefined, transactionChargeKobo: fee,
        split: state.tsaAccount && state.tsaBankCode
          ? { rentKobo: s.totalKobo, feeKobo: fee, tsaAccount: state.tsaAccount, tsaBankCode: state.tsaBankCode, tsaName: state.branding?.displayName ?? state.name }
          : undefined,
      });
      if (init.providerRef) await Payment.updateOne({ reference }, { providerRef: init.providerRef });
      res.json({ ...init, provider: providerName, amountKobo: total, breakdown: { ...s, feeKobo: fee } });
    } catch (e) {
      await Payment.updateOne({ reference, status: 'PENDING' }, { status: 'FAILED' }); // never leave an orphaned pending payment
      throw e;
    }
  }),
);

// Staff: payments, newest first
router.get(
  '/',
  requireAuth,
  requireRole('SUPER_ADMIN', 'STATE_ADMIN', 'OFFICER'),
  authTenant,
  asyncHandler(async (req, res) => {
    const q = z.object({
      status: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'MISMATCH']).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query);
    const filter: Record<string, unknown> = { stateId: req.stateId, ...(q.status ? { status: q.status } : {}) };
    if (req.user?.role === 'OFFICER' && req.user.lgaId) filter.billId = { $in: await Bill.distinct('_id', { stateId: req.stateId, lgaId: req.user.lgaId }) }; // officers see their own LGA only
    const [rows, total] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      Payment.countDocuments(filter),
    ]);
    const bills = await Bill.find({ _id: { $in: rows.map((r) => r.billId) } }).select('titleId year lgaId').lean();
    const titles = await Title.find({ _id: { $in: bills.map((b) => b.titleId) } }).select('fileNo').lean();
    const lgas = await Lga.find({ _id: { $in: bills.map((b) => b.lgaId) } }).select('name').lean();
    const billBy = new Map(bills.map((b) => [String(b._id), b]));
    const titleBy = new Map(titles.map((t) => [String(t._id), t.fileNo]));
    const lgaBy = new Map(lgas.map((l) => [String(l._id), l.name]));
    res.json({
      page: q.page, limit: q.limit, total,
      items: rows.map((p) => {
        const b = billBy.get(String(p.billId));
        return {
          id: p._id, reference: p.reference, status: p.status, amountPaidKobo: p.amountPaidKobo, penaltyKobo: p.penaltyKobo,
          convenienceFeeKobo: p.convenienceFeeKobo, paidAt: p.paidAt ?? null, createdAt: (p as any).createdAt,
          fileNo: b ? titleBy.get(String(b.titleId)) : null, lga: b ? lgaBy.get(String(b.lgaId)) : null, year: b?.year ?? null,
        };
      }),
    });
  }),
);

// Public: the payment callback page polls this until the receipt exists. A pending payment is re-checked with
// the provider on demand (throttled), so it does not depend on a webhook arriving.
const lastCheck = new Map<string, number>();
const CHECK_GAP_MS = Number(process.env.STATUS_CHECK_INTERVAL_MS ?? 4000);
router.get(
  '/status/:reference',
  asyncHandler(async (req, res) => {
    const ref = req.params.reference;
    let payment = await Payment.findOne({ reference: ref }).lean();
    if (!payment) throw new AppError(404, 'Payment not found');
    if (payment.status === 'PENDING' && Date.now() - (lastCheck.get(ref) ?? 0) >= CHECK_GAP_MS) {
      lastCheck.set(ref, Date.now());
      if (lastCheck.size > 5000) lastCheck.clear();
      await finalizePayment(ref).catch((e) => console.error('On-demand verify failed:', e.message));
      payment = (await Payment.findOne({ reference: ref }).lean())!;
    }
    const receipt = payment.status === 'SUCCESS' ? await Receipt.findOne({ billId: payment.billId }).lean() : null;
    res.json({
      status: payment.status,
      amountKobo: payment.amountPaidKobo,
      receiptNo: receipt?.receiptNo ?? null,
      pdfPath: receipt ? `/api/v1/receipts/${receipt.receiptNo}/pdf` : null,
    });
  }),
);

export default router;
