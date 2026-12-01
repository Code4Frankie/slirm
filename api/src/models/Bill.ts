import { Schema, model } from 'mongoose';

// Penalty is NOT stored while the bill is open: it is computed from dueDate
// (see utils/penalty.ts) and frozen into penaltyKobo at the moment of payment.
const billSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    titleId: { type: Schema.Types.ObjectId, ref: 'Title', required: true },
    lgaId: { type: Schema.Types.ObjectId, ref: 'Lga', required: true }, // denormalised for dashboard aggregations
    year: { type: Number, required: true },
    baseAmountKobo: { type: Number, required: true, min: 0 },
    dueDate: { type: Date, required: true },
    penaltyKobo: { type: Number, default: 0 }, // frozen at payment
    status: { type: String, enum: ['UNPAID', 'PAID', 'OVERDUE'], default: 'UNPAID' },
    paidAt: Date,
  },
  { timestamps: true },
);
billSchema.index({ titleId: 1, year: 1 }, { unique: true }); // makes bill generation safe to re-run
billSchema.index({ stateId: 1, year: 1, status: 1 });
billSchema.index({ stateId: 1, lgaId: 1, year: 1 });

export const Bill = model('Bill', billSchema);
