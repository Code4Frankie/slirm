import { Schema, model } from 'mongoose';

const receiptSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    billId: { type: Schema.Types.ObjectId, ref: 'Bill', required: true, unique: true },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    receiptNo: { type: String, required: true, unique: true },
    qrCodeUrl: String,
    pdfUrl: String,
    issuedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

export const Receipt = model('Receipt', receiptSchema);
