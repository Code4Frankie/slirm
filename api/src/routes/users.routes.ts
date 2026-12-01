import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth';
import { authTenant } from '../middleware/tenant';
import { AuditLog } from '../models/AuditLog';
import { Lga } from '../models/Lga';
import { User } from '../models/User';
import { AppError, asyncHandler } from '../utils/http';
import { generateTempPassword } from '../utils/password';

const router = Router();
router.use(requireAuth, requireRole('SUPER_ADMIN', 'STATE_ADMIN'), authTenant);

type Actor = { id: string; role: string };
/** A state admin manages officers; only a super admin manages state admins. Nobody manages super admins here. */
const canManage = (actor: Actor, targetRole: string) =>
  targetRole !== 'SUPER_ADMIN' && (actor.role === 'SUPER_ADMIN' || targetRole === 'OFFICER');
const assignable = (actor: Actor) => (actor.role === 'SUPER_ADMIN' ? ['STATE_ADMIN', 'OFFICER'] : ['OFFICER']);
const validId = (id: string) => /^[a-f0-9]{24}$/.test(id);

const shape = (u: any, lgas: Map<string, string>) => ({
  id: u._id, name: u.name, email: u.email, role: u.role, isActive: u.isActive,
  lgaId: u.lgaId ? String(u.lgaId) : null, lga: u.lgaId ? lgas.get(String(u.lgaId)) ?? null : null,
  mustChangePassword: !!u.mustChangePassword, lastLoginAt: u.lastLoginAt ?? null,
});

router.get('/', asyncHandler(async (req, res) => {
  const users = await User.find({ stateId: req.stateId, role: { $in: ['STATE_ADMIN', 'OFFICER'] } }).sort({ role: 1, name: 1 }).limit(500).lean();
  const lgas = new Map((await Lga.find({ stateId: req.stateId }).lean()).map((l) => [String(l._id), l.name]));
  res.json(users.map((u) => shape(u, lgas)));
}));

const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(['STATE_ADMIN', 'OFFICER']),
  lgaId: z.string().optional(),
});

// The temporary password is returned ONCE, here, and never stored in readable form. The admin passes it on
// securely; the new user must replace it at first sign-in.
router.post('/', asyncHandler(async (req, res) => {
  const body = createSchema.parse(req.body);
  if (!assignable(req.user!).includes(body.role)) throw new AppError(403, 'You cannot create that kind of account.');
  if (body.role === 'OFFICER') {
    if (!body.lgaId || !validId(body.lgaId) || !(await Lga.exists({ _id: body.lgaId, stateId: req.stateId }))) throw new AppError(400, 'Choose the LGA this officer works in.');
  }
  if (await User.exists({ email: body.email })) throw new AppError(409, 'There is already an account with that email.');

  const temporaryPassword = generateTempPassword();
  const user = await User.create({
    name: body.name, email: body.email, role: body.role, stateId: req.stateId,
    lgaId: body.role === 'OFFICER' ? body.lgaId : undefined,
    passwordHash: await bcrypt.hash(temporaryPassword, 12), mustChangePassword: true, createdBy: req.user!.id,
  });
  await AuditLog.create({ stateId: req.stateId, userId: req.user!.id, action: 'USER_CREATED', entity: 'User', entityId: String(user._id), meta: { email: body.email, role: body.role } });
  res.status(201).json({ id: user._id, email: user.email, temporaryPassword });
}));

const patchSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  role: z.enum(['STATE_ADMIN', 'OFFICER']).optional(),
  lgaId: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, 'Nothing to update');

async function target(req: any) {
  if (!validId(req.params.id)) throw new AppError(404, 'User not found');
  const u = await User.findOne({ _id: req.params.id, stateId: req.stateId });
  if (!u) throw new AppError(404, 'User not found');
  if (!canManage(req.user, u.role)) throw new AppError(403, 'You cannot manage this account.');
  return u;
}

router.patch('/:id', asyncHandler(async (req, res) => {
  const body = patchSchema.parse(req.body);
  const u = await target(req);
  const self = String(u._id) === req.user!.id;
  if (self && (body.isActive === false || body.role)) throw new AppError(400, 'You cannot deactivate yourself or change your own role.');
  if (body.role && !assignable(req.user!).includes(body.role)) throw new AppError(403, 'You cannot assign that role.');

  if (body.name) u.name = body.name;
  if (body.role) u.role = body.role;
  if (body.lgaId !== undefined) {
    if (body.lgaId && (!validId(body.lgaId) || !(await Lga.exists({ _id: body.lgaId, stateId: req.stateId })))) throw new AppError(400, 'That LGA is not in this state.');
    u.lgaId = body.lgaId ? new Types.ObjectId(body.lgaId) : undefined;
  }
  if (u.role === 'OFFICER' && !u.lgaId) throw new AppError(400, 'An officer needs an LGA.');
  if (u.role === 'STATE_ADMIN') u.lgaId = undefined;
  if (body.isActive !== undefined) u.isActive = body.isActive;
  if (body.isActive === false || body.role) u.tokenVersion += 1; // takes effect on their next request
  await u.save();
  await AuditLog.create({ stateId: req.stateId, userId: req.user!.id, action: 'USER_UPDATED', entity: 'User', entityId: String(u._id), meta: { fields: Object.keys(body) } });
  res.json({ id: u._id, isActive: u.isActive, role: u.role });
}));

router.post('/:id/reset-password', asyncHandler(async (req, res) => {
  const u = await target(req);
  const temporaryPassword = generateTempPassword();
  u.passwordHash = await bcrypt.hash(temporaryPassword, 12);
  u.mustChangePassword = true;
  u.tokenVersion += 1; // ends their current sessions
  u.failedLogins = 0; u.lockedUntil = undefined;
  await u.save();
  await AuditLog.create({ stateId: req.stateId, userId: req.user!.id, action: 'PASSWORD_RESET', entity: 'User', entityId: String(u._id) });
  res.json({ id: u._id, temporaryPassword });
}));

export default router;
