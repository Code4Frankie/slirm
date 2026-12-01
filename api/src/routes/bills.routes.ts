import { Router } from 'express';
import { publicTenant } from '../middleware/tenant';
import { Bill } from '../models/Bill';
import { State } from '../models/State';
import { Title } from '../models/Title';
import { billSummary } from '../services/billing.service';
import { fileNoKey } from '../utils/fileNo';
import { calculateConvenienceFeeKobo } from '../utils/penalty';
import { AppError, asyncHandler } from '../utils/http';

const router = Router();

// Public: bills (with live penalty) for a file number
router.get(
  '/:fileNo',
  publicTenant,
  asyncHandler(async (req, res) => {
    const title = await Title.findOne({ stateId: req.stateId, fileNoKey: fileNoKey(req.params.fileNo) }).lean();
    if (!title) throw new AppError(404, 'Title not found');
    const state = await State.findById(req.stateId).lean();
    const bills = await Bill.find({ titleId: title._id }).sort({ year: -1 }).lean();
    res.json({
      fileNo: title.fileNo,
      bills: bills.map((b) => {
        const summary = billSummary(b, state!.config!.penaltyRatePercent ?? 10);
        // show the fee up front so the amount at checkout is never a surprise
        const feeKobo = summary.status === 'PAID' ? 0 : calculateConvenienceFeeKobo(state!.config as any, summary.totalKobo);
        return { id: b._id, year: b.year, dueDate: b.dueDate, ...summary, feeKobo, payableKobo: summary.totalKobo + feeKobo };
      }),
    });
  }),
);

export default router;
