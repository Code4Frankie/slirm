import { Schema, model } from 'mongoose';

// Ground-rent rate card: used to calculate rent when the GIS has no rent field.
const rentRateSchema = new Schema(
  {
    landUse: { type: String, required: true },
    lgaId: { type: Schema.Types.ObjectId, ref: 'Lga' }, // omit = state-wide default
    ratePerSqmKobo: { type: Number, required: true, min: 0 },
    minimumKobo: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

// A "state" is a tenant. Everything state-specific lives here so onboarding
// a new state = adding a record, not changing code.
const stateSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true }, // BN, NS
    zone: String, // geopolitical zone, for display and filtering
    tsaAccount: String,
    tsaBank: String,
    tsaBankCode: String, // CBN bank code of the TSA account (needed for Remita split payments)
    paymentProvider: { type: String, enum: ['paystack', 'remita'], default: 'paystack' },
    paystackSubaccountCode: String, // leave empty in test/demo mode
    config: {
      penaltyRatePercent: { type: Number, default: 10 }, // per month, simple (not compounded)
      dueMonth: { type: Number, default: 3, min: 1, max: 12 },
      dueDay: { type: Number, default: 31, min: 1, max: 31 },
      convenienceFee: {
        kind: { type: String, enum: ['FLAT', 'PERCENT'], default: 'FLAT' },
        value: { type: Number, default: 0 }, // FLAT = kobo, PERCENT = % of rent+penalty
      },
      rentRates: { type: [rentRateSchema], default: [] },
      landUses: {
        type: [String],
        default: ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'AGRICULTURAL', 'INSTITUTIONAL'],
      },
    },
    branding: { displayName: String, logoUrl: String },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const State = model('State', stateSchema);
