import { Schema, model } from 'mongoose';

// A saved "how this state's GIS export maps onto SLIRMS" profile, so repeat uploads are one click.
const importMappingSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    name: { type: String, required: true, trim: true },
    config: { type: Schema.Types.Mixed, required: true }, // validated by mappingSchema (services/importMapping.ts)
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
importMappingSchema.index({ stateId: 1, name: 1 }, { unique: true });

export const ImportMapping = model('ImportMapping', importMappingSchema);
