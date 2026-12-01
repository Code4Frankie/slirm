import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { authTenant } from '../middleware/tenant';
import { AuditLog } from '../models/AuditLog';
import { Bill } from '../models/Bill';
import { State } from '../models/State';
import { Title } from '../models/Title';
import { generateBillsForState } from '../services/billGeneration.service';
import { notifyBillsGenerated } from '../services/notifications.service';
import { AppError, asyncHandler } from '../utils/http';

const router = Router();
router.use(requireAuth, requireRole('SUPER_ADMIN', 'STATE_ADMIN'), authTenant);

const yearSchema = z.coerce.number().int().refine((y) => Math.abs(y - new Date().getUTCFullYear()) <= 1, 'Choose last year, this year or next year');

// What generating would do, before anyone presses the button.
router.get('/preview', asyncHandler(async (req, res) => {
  const year = yearSchema.parse(req.query.year ?? new Date().getUTCFullYear());
  const billable = await Title.find({ stateId: req.stateId, status: 'ACTIVE', annualRentKobo: { $gt: 0 } }).distinct('_id');
  const billed = new Set((await Bill.find({ stateId: req.stateId, year }).distinct('titleId')).map(String));
  const toCreate = billable.filter((id) => !billed.has(String(id))).length;
  res.json({ year, billableTitles: billable.length, alreadyBilled: billable.length - toCreate, toCreate, needsReview: await Title.countDocuments({ stateId: req.stateId, status: 'NEEDS_REVIEW' }) });
}));

// Creates the year's missing bills. Safe to repeat: a title that already has that year's bill is left alone.
// Owners are only texted if asked for (notify), because a first run for a new state should not message everyone by surprise.
router.post('/generate', asyncHandler(async (req, res) => {
  const b = z.object({ year: yearSchema.optional(), notify: z.boolean().default(false) }).parse(req.body ?? {});
  const year = b.year ?? new Date().getUTCFullYear();
  const state = await State.findById(req.stateId).lean();
  if (!state) throw new AppError(404, 'State not found');
  const created = await generateBillsForState(state, year);
  await AuditLog.create({ stateId: req.stateId, userId: req.user!.id, action: 'BILLS_GENERATED', entity: 'State', entityId: String(req.stateId), meta: { year, created, notify: b.notify } });
  if (b.notify && created > 0) notifyBillsGenerated(state as any, year).catch((e) => console.error('Bill notifications failed:', e.message)); // in the background
  res.json({ year, created, notifying: b.notify && created > 0 });
}));

export default router;
