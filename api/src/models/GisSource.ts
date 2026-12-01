import { Schema, model } from 'mongoose';

// A connection to a state's GIS: where to read titles from, how its columns map onto ours, and when to sync.
const gisSourceSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    name: { type: String, required: true, trim: true },
    type: { type: String, enum: ['ARCGIS', 'WFS', 'URL'], required: true },
    url: { type: String, required: true },
    options: { type: Schema.Types.Mixed, default: {} },
    auth: {
      type: { type: String, enum: ['NONE', 'BEARER', 'BASIC', 'HEADER', 'ARCGIS_TOKEN'], default: 'NONE' },
      headerName: String,
      username: String,
    },
    secretEnc: { type: String, select: false }, // encrypted; never returned by the API
    mapping: { type: Schema.Types.Mixed },
    enabled: { type: Boolean, default: true },
    schedule: { type: String, enum: ['MANUAL', 'NIGHTLY'], default: 'MANUAL' },
    flagMissing: { type: Boolean, default: true },
    lockedAt: Date, // set while a sync is running; a stale lock (30+ minutes) is ignored
    lastRunAt: Date,
    lastStatus: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
gisSourceSchema.index({ stateId: 1, name: 1 }, { unique: true });

export const GisSource = model('GisSource', gisSourceSchema);
