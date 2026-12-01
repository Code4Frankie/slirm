import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { User } from '../models/User';
import { AppError } from '../utils/http';

export type Role = 'SUPER_ADMIN' | 'STATE_ADMIN' | 'OFFICER' | 'CITIZEN';
export interface AuthUser {
  id: string;
  role: Role;
  stateId?: string;
  lgaId?: string;
  mustChangePassword?: boolean;
}

/** The token only says who you are and which session generation it belongs to. Role, state and
 *  active status are read fresh from the database on every request, so deactivating a user or
 *  changing their role takes effect immediately rather than when their token expires. */
export function signToken(u: { id: string; tokenVersion: number }) {
  return jwt.sign({ id: u.id, tv: u.tokenVersion }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN } as jwt.SignOptions);
}

const authenticate = (allowPasswordChange: boolean) => async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) throw new AppError(401, 'Missing token');
    let payload: { id?: string; tv?: number };
    try { payload = jwt.verify(header.slice(7), env.JWT_SECRET) as typeof payload; } catch { throw new AppError(401, 'Invalid or expired token'); }

    const u = payload.id ? await User.findById(payload.id).select('role stateId lgaId isActive tokenVersion mustChangePassword').lean() : null;
    if (!u || !u.isActive || u.tokenVersion !== payload.tv) throw new AppError(401, 'Session expired. Please sign in again.');
    if (u.mustChangePassword && !allowPasswordChange) throw new AppError(403, 'You must change your temporary password first.', 'PASSWORD_CHANGE_REQUIRED');

    req.user = { id: String(u._id), role: u.role as Role, stateId: u.stateId ? String(u.stateId) : undefined, lgaId: u.lgaId ? String(u.lgaId) : undefined, mustChangePassword: !!u.mustChangePassword };
    next();
  } catch (e) { next(e); }
};

export const requireAuth = authenticate(false);
/** Only for the endpoints a user with a temporary password may call: who am I, and change my password. */
export const requireAuthAllowingPasswordChange = authenticate(true);

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) throw new AppError(403, 'Forbidden');
    next();
  };
