import { Router } from 'express';
import { Lga } from '../models/Lga';
import { State } from '../models/State';
import { AppError, asyncHandler } from '../utils/http';

const router = Router();

// All 36 states + FCT. isActive = live/demo state with data; others are listed but not onboarded.
router.get(
  '/states',
  asyncHandler(async (_req, res) => {
    const states = await State.find().select('name code zone isActive').sort({ name: 1 }).lean();
    res.json(states.map((s) => ({ id: s._id, name: s.name, code: s.code, zone: s.zone, isActive: s.isActive })));
  }),
);

router.get(
  '/states/:code/lgas',
  asyncHandler(async (req, res) => {
    const state = await State.findOne({ code: req.params.code.toUpperCase() }).select('_id').lean();
    if (!state) throw new AppError(404, 'Unknown state');
    const lgas = await Lga.find({ stateId: state._id }).select('name').sort({ name: 1 }).lean();
    res.json(lgas.map((l) => ({ id: l._id, name: l.name })));
  }),
);

export default router;
