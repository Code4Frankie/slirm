import { Schema, model } from 'mongoose';

const lgaSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    name: { type: String, required: true, trim: true },
  },
  { timestamps: true },
);
lgaSchema.index({ stateId: 1, name: 1 }, { unique: true });

export const Lga = model('Lga', lgaSchema);
