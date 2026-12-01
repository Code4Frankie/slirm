import { NextFunction, Request, Response } from 'express';
import { Types } from 'mongoose';
import { State } from '../models/State';
import { AppError, asyncHandler } from '../utils/http';

/** Authenticated routes: tenant comes from the JWT, never from client input.
 *  Only SUPER_ADMIN may choose a state (?state_id=). */
export function authTenant(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw new AppError(401, 'Unauthenticated');
  if (req.user.role === 'SUPER_ADMIN') {
    const q = req.query.state_id;
    if (typeof q !== 'string' || !Types.ObjectId.isValid(q)) throw new AppError(400, 'state_id is required');
    req.stateId = q;
  } else {
    if (!req.user.stateId) throw new AppError(403, 'User has no state');
    req.stateId = req.user.stateId;
  }
  next();
}

/** Public routes (citizen search/pay, receipt verify): tenant from ?state=BN or x-state-code header. */
export const publicTenant = asyncHandler(async (req, _res, next) => {
  const code = String(req.query.state ?? req.header('x-state-code') ?? '').trim().toUpperCase();
  if (!code) throw new AppError(400, 'state code is required (?state=BN)');
  const state = await State.findOne({ code, isActive: true }).select('_id');
  if (!state) throw new AppError(404, 'Unknown state');
  req.stateId = String(state._id);
  next();
});
