import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { authTenant } from '../middleware/tenant';
import { Bill } from '../models/Bill';
import { Payment } from '../models/Payment';
import { State } from '../models/State';
import { billSummary } from '../services/billing.service';
import { asyncHandler } from '../utils/http';

const router = Router();
router.use(requireAuth, requireRole('SUPER_ADMIN', 'STATE_ADMIN', 'OFFICER'), authTenant);

const yearOf = (v: unknown) => Number(v) || new Date().getUTCFullYear();
const oid = (v: unknown) => (typeof v === 'string' && Types.ObjectId.isValid(v) ? new Types.ObjectId(v) : undefined);

router.get(
  '/igr-summary',
  asyncHandler(async (req, res) => {
    const stateId = new Types.ObjectId(req.stateId);
    const year = yearOf(req.query.year);
    const lgaId = req.user?.role === 'OFFICER' && req.user.lgaId ? new Types.ObjectId(req.user.lgaId) : oid(req.query.lga_id);
    const now = new Date();
    // payments carry no LGA of their own: scope them through the bills they paid (officers, and any LGA filter an admin picks)
    const lgaBillIds = lgaId ? await Bill.find({ stateId, lgaId }).distinct('_id') : undefined;
    const payScope = lgaBillIds ? { billId: { $in: lgaBillIds } } : {};

    const match: Record<string, unknown> = { stateId, year, ...(lgaId ? { lgaId } : {}) };
    const paidAmount = { $add: ['$baseAmountKobo', '$penaltyKobo'] };

    const byLga = await Bill.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$lgaId',
          billCount: { $sum: 1 },
          paidCount: { $sum: { $cond: [{ $eq: ['$status', 'PAID'] }, 1, 0] } },
          expectedKobo: { $sum: '$baseAmountKobo' },
          collectedKobo: { $sum: { $cond: [{ $eq: ['$status', 'PAID'] }, paidAmount, 0] } },
        },
      },
      { $lookup: { from: 'lgas', localField: '_id', foreignField: '_id', as: 'lga' } },
      { $project: { _id: 0, lgaId: '$_id', lga: { $arrayElemAt: ['$lga.name', 0] }, billCount: 1, paidCount: 1, expectedKobo: 1, collectedKobo: 1 } },
      { $sort: { lga: 1 } },
    ]);

    const totals = byLga.reduce(
      (t, r) => ({
        billCount: t.billCount + r.billCount, paidCount: t.paidCount + r.paidCount,
        expectedKobo: t.expectedKobo + r.expectedKobo, collectedKobo: t.collectedKobo + r.collectedKobo,
      }),
      { billCount: 0, paidCount: 0, expectedKobo: 0, collectedKobo: 0 },
    );

    const [overdue] = await Bill.aggregate([
      { $match: { ...match, status: { $ne: 'PAID' }, dueDate: { $lt: now } } },
      { $group: { _id: null, count: { $sum: 1 }, baseKobo: { $sum: '$baseAmountKobo' } } },
    ]);

    // collections by month (each payment's rent + penalty portion, excluding our convenience fee)
    const monthlyRaw = await Payment.aggregate([
      { $match: { stateId, ...payScope, status: 'SUCCESS', paidAt: { $gte: new Date(Date.UTC(year, 0, 1)), $lt: new Date(Date.UTC(year + 1, 0, 1)) } } },
      { $group: { _id: { $month: '$paidAt' }, collectedKobo: { $sum: '$rentPortionKobo' }, payments: { $sum: 1 } } },
    ]);
    const monthly = Array.from({ length: 12 }, (_, i) => {
      const m = monthlyRaw.find((r) => r._id === i + 1);
      return { month: i + 1, collectedKobo: m?.collectedKobo ?? 0, payments: m?.payments ?? 0 };
    });

    const liveFeed = await Payment.find({ stateId, ...payScope, status: 'SUCCESS' })
      .sort({ paidAt: -1 }).limit(10).select('amountPaidKobo paidAt reference').lean();

    res.json({ year, totals, overdue: { count: overdue?.count ?? 0, baseKobo: overdue?.baseKobo ?? 0 }, byLga, monthly, liveFeed });
  }),
);

// Unpaid bills past their due date, with today's penalty. ?format=csv exports the lot (max 50,000 rows).
router.get(
  '/defaulters',
  asyncHandler(async (req, res) => {
    const q = z.object({
      year: z.coerce.number().int().optional(),
      lga_id: z.string().optional(),
      format: z.enum(['json', 'csv']).default('json'),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query);
    const year = yearOf(q.year);
    const lga = req.user?.role === 'OFFICER' && req.user.lgaId ? req.user.lgaId : q.lga_id;
    const filter: Record<string, unknown> = {
      stateId: req.stateId, year, status: { $ne: 'PAID' }, dueDate: { $lt: new Date() },
      ...(oid(lga) ? { lgaId: oid(lga) } : {}),
    };
    const state = await State.findById(req.stateId).lean();
    const rate = (state?.config as any)?.penaltyRatePercent ?? 10;
    const shape = (b: any) => {
      const s = billSummary(b, rate);
      return {
        billId: b._id, fileNo: b.titleId?.fileNo, ownerName: b.titleId?.ownerName ?? '', phone: b.titleId?.phone ?? null,
        lga: b.lgaId?.name, year: b.year, dueDate: b.dueDate, baseKobo: s.baseKobo, penaltyKobo: s.penaltyKobo, totalKobo: s.totalKobo,
      };
    };

    if (q.format === 'csv') {
      const bills = await Bill.find(filter).populate('titleId', 'fileNo ownerName phone').populate('lgaId', 'name').sort({ baseAmountKobo: -1 }).limit(50_000).lean();
      const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = ['file_no,owner_name,phone,lga,year,due_date,rent_ngn,penalty_ngn,total_ngn'];
      for (const b of bills) {
        const r = shape(b);
        lines.push([r.fileNo, r.ownerName, r.phone, r.lga, r.year, new Date(r.dueDate).toISOString().slice(0, 10), r.baseKobo / 100, r.penaltyKobo / 100, r.totalKobo / 100].map(esc).join(','));
      }
      return res.type('text/csv').attachment(`defaulters-${year}.csv`).send(lines.join('\n') + '\n');
    }

    const [bills, total] = await Promise.all([
      Bill.find(filter).populate('titleId', 'fileNo ownerName phone').populate('lgaId', 'name')
        .sort({ baseAmountKobo: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      Bill.countDocuments(filter),
    ]);
    res.json({ year, page: q.page, limit: q.limit, total, items: bills.map(shape) });
  }),
);

export default router;
