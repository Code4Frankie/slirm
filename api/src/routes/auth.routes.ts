import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuthAllowingPasswordChange, signToken } from '../middleware/auth';
import { AuditLog } from '../models/AuditLog';
import { State } from '../models/State';
import { User } from '../models/User';
import { AppError, asyncHandler } from '../utils/http';
import { passwordProblem } from '../utils/password';

const router = Router();
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
// compared against when the email is unknown, so "no such user" and "wrong password" take the same time
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await User.findOne({ email: email.toLowerCase(), isActive: true }).select('+passwordHash');

    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new AppError(429, `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
    }
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) {
      if (user) {
        const fails = user.failedLogins + 1;
        await User.updateOne({ _id: user._id }, fails >= MAX_FAILED
          ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) }
          : { failedLogins: fails });
        await AuditLog.create({ stateId: user.stateId, userId: user._id, action: fails >= MAX_FAILED ? 'LOGIN_LOCKED' : 'LOGIN_FAILED' });
      }
      throw new AppError(401, 'Invalid credentials'); // same message either way
    }

    await User.updateOne({ _id: user._id }, { failedLogins: 0, $unset: { lockedUntil: 1 }, lastLoginAt: new Date() });
    await AuditLog.create({ stateId: user.stateId, userId: user._id, action: 'LOGIN' });
    res.json({
      token: signToken({ id: String(user._id), tokenVersion: user.tokenVersion }),
      user: { id: user._id, name: user.name, email: user.email, role: user.role, stateId: user.stateId, mustChangePassword: user.mustChangePassword },
    });
  }),
);

router.get(
  '/me',
  requireAuthAllowingPasswordChange,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user!.id).lean();
    if (!user) throw new AppError(401, 'Account not found');
    const state = user.stateId ? await State.findById(user.stateId).lean() : null;
    res.json({
      user: { id: user._id, name: user.name, email: user.email, role: user.role, lgaId: user.lgaId ?? null, mustChangePassword: !!user.mustChangePassword },
      state: state ? { id: state._id, code: state.code, name: state.branding?.displayName ?? state.name } : null,
    });
  }),
);

const changeSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string() });

router.post(
  '/change-password',
  requireAuthAllowingPasswordChange,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = changeSchema.parse(req.body);
    const user = await User.findById(req.user!.id).select('+passwordHash');
    if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) throw new AppError(400, 'Your current password is not correct.');
    if (newPassword === currentPassword) throw new AppError(400, 'Choose a password you have not used just now.');
    const problem = passwordProblem(newPassword);
    if (problem) throw new AppError(400, problem);

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    user.mustChangePassword = false;
    user.passwordChangedAt = new Date();
    user.tokenVersion += 1; // signs out every other session
    await user.save();
    await AuditLog.create({ stateId: user.stateId, userId: user._id, action: 'PASSWORD_CHANGED' });
    res.json({ token: signToken({ id: String(user._id), tokenVersion: user.tokenVersion }) });
  }),
);

export default router;
