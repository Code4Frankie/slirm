import { Schema, model } from 'mongoose';

const paymentSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    billId: { type: Schema.Types.ObjectId, ref: 'Bill', required: true },
    provider: { type: String, enum: ['paystack', 'remita'], default: 'paystack' },
    providerRef: String, // Remita Retrieval Reference Number (RRR)
    reference: { type: String, required: true, unique: true }, // paystack_ref
    amountPaidKobo: { type: Number, required: true }, // rent + penalty + fee
    rentPortionKobo: { type: Number, required: true }, // base + penalty (goes to TSA)
    penaltyKobo: { type: Number, default: 0 },
    convenienceFeeKobo: { type: Number, default: 0 }, // goes to FrankieCode
    status: { type: String, enum: ['PENDING', 'SUCCESS', 'FAILED', 'MISMATCH'], default: 'PENDING' },
    paidAt: Date,
  },
  { timestamps: true },
);
paymentSchema.index({ billId: 1 });
paymentSchema.index({ providerRef: 1 }, { sparse: true });
paymentSchema.index({ stateId: 1, status: 1, paidAt: -1 }); // live feed

export const Payment = model('Payment', paymentSchema);
