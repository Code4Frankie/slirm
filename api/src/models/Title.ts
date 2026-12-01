import { Schema, model } from 'mongoose';

export const TITLE_STATUSES = ['ACTIVE', 'INACTIVE', 'REVOKED', 'NEEDS_REVIEW'] as const;

const titleSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    fileNo: { type: String, required: true, trim: true }, // as the registry writes it
    fileNoKey: { type: String, required: true }, // letters+digits only, see utils/fileNo.ts
    gisId: String, // parcel / object id in the source GIS
    source: { type: String, enum: ['MANUAL', 'UPLOAD', 'GIS'], default: 'UPLOAD' },
    lastSyncedAt: Date,
    gisMissingSince: Date, // set when a full GIS sync no longer contains this title
    ownerName: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true },
    lgaId: { type: Schema.Types.ObjectId, ref: 'Lga', required: true },
    landUse: { type: String, required: true },
    plotSizeSqm: { type: Number, min: 0 },
    annualRentKobo: { type: Number, required: true, min: 0, default: 0 },
    rentSource: { type: String, enum: ['FILE', 'CALCULATED', 'MANUAL'] },
    // Only ACTIVE titles with rent > 0 are billed. NEEDS_REVIEW = imported but cannot be billed yet.
    status: { type: String, enum: TITLE_STATUSES, default: 'ACTIVE' },
    reviewFlags: { type: [String], default: [] },
    // Pin for maps. The full parcel polygon stays in the GIS.
    location: {
      type: { type: String, enum: ['Point'], default: undefined },
      coordinates: { type: [Number], default: undefined },
    },
  },
  { timestamps: true },
);
titleSchema.index({ stateId: 1, fileNoKey: 1 }, { unique: true });
titleSchema.index({ stateId: 1, gisId: 1 }, { unique: true, partialFilterExpression: { gisId: { $type: 'string' } } });
titleSchema.index({ stateId: 1, status: 1 });
titleSchema.index({ lgaId: 1 });
titleSchema.index({ location: '2dsphere' }, { sparse: true });

export const Title = model('Title', titleSchema);
