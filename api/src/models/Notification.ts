import { Schema, model } from 'mongoose';

// One row per message we try to send: an audit trail, and (via dedupeKey) a guard against sending the same message twice.
const notificationSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    titleId: { type: Schema.Types.ObjectId, ref: 'Title' },
    billId: { type: Schema.Types.ObjectId, ref: 'Bill' },
    phone: { type: String, required: true },
    kind: { type: String, enum: ['BILL_GENERATED', 'REMINDER', 'OVERDUE', 'PAYMENT_CONFIRMED'], required: true },
    channel: { type: String, enum: ['sms', 'whatsapp'], default: 'sms' }, // the channel that was actually used
    message: { type: String, required: true },
    status: { type: String, enum: ['QUEUED', 'SENT', 'FAILED'], default: 'QUEUED' },
    providerId: String,
    error: String,
    dedupeKey: String,
    sentAt: Date,
  },
  { timestamps: true },
);
notificationSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
notificationSchema.index({ stateId: 1, createdAt: -1 });

export const Notification = model('Notification', notificationSchema);
