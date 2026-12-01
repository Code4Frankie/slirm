import { Schema, model } from 'mongoose';

export const ROLES = ['SUPER_ADMIN', 'STATE_ADMIN', 'OFFICER', 'CITIZEN'] as const;

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true },
    stateId: { type: Schema.Types.ObjectId, ref: 'State' }, // absent only for SUPER_ADMIN
    lgaId: { type: Schema.Types.ObjectId, ref: 'Lga' },
    isActive: { type: Boolean, default: true },
    mustChangePassword: { type: Boolean, default: false }, // true after an admin sets a temporary password
    failedLogins: { type: Number, default: 0 },
    lockedUntil: Date,
    tokenVersion: { type: Number, default: 0 }, // bump to sign the user out everywhere
    lastLoginAt: Date,
    passwordChangedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export const User = model('User', userSchema);
