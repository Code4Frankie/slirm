import { Schema, model } from 'mongoose';

const gisSyncRunSchema = new Schema(
  {
    stateId: { type: Schema.Types.ObjectId, ref: 'State', required: true },
    sourceId: { type: Schema.Types.ObjectId, ref: 'GisSource', required: true },
    trigger: { type: String, enum: ['MANUAL', 'SCHEDULED'], required: true },
    dryRun: { type: Boolean, default: false },
    force: { type: Boolean, default: false },
    status: { type: String, enum: ['RUNNING', 'SUCCESS', 'ABORTED', 'FAILED'], default: 'RUNNING' },
    startedAt: { type: Date, default: Date.now },
    finishedAt: Date,
    counts: {
      fetched: { type: Number, default: 0 }, valid: { type: Number, default: 0 }, rejected: { type: Number, default: 0 },
      created: { type: Number, default: 0 }, updated: { type: Number, default: 0 }, unchanged: { type: Number, default: 0 },
      missing: { type: Number, default: 0 }, flaggedMissing: { type: Number, default: 0 },
      needsReview: { type: Number, default: 0 }, billsCreated: { type: Number, default: 0 },
    },
    guard: String, // why nothing was written (or why missing titles were not flagged)
    changes: { type: [Schema.Types.Mixed], default: [] }, // first 100 field-level changes, for review
    problems: { type: [Schema.Types.Mixed], default: [] }, // first 100 rejected rows / conflicts (not called "errors": Mongoose reserves that name)
    error: String,
    triggeredBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
gisSyncRunSchema.index({ stateId: 1, sourceId: 1, startedAt: -1 });

export const GisSyncRun = model('GisSyncRun', gisSyncRunSchema);
