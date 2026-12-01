import { Schema, model } from 'mongoose';

const auditLogSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State' },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    action: { type: String, required: true }, // e.g. TITLES_BULK_UPLOAD, LOGIN
    entity: String,
    entityId: String,
    meta: Schema.Types.Mixed,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditLogSchema.index({ stateId: 1, createdAt: -1 });

export const AuditLog = model('AuditLog', auditLogSchema);
