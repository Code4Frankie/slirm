// Nightly Render Cron Job: node dist/jobs/syncGis.js   (or: npm run job:gis)
// Syncs every enabled source whose schedule is NIGHTLY, one after another.
import mongoose from 'mongoose';
import { connectDb } from '../config/db';
import { GisSource } from '../models/GisSource';
import { startSync } from '../services/gis/sync';

async function run() {
  await connectDb();
  for (const s of await GisSource.find({ enabled: true, schedule: 'NIGHTLY' }).select('name stateId').lean()) {
    try {
      const { runId, done } = await startSync(String(s._id), { trigger: 'SCHEDULED' });
      await done;
      console.log(`[${s.name}] run ${runId} finished`);
    } catch (e: any) {
      console.error(`[${s.name}] not started: ${e.message}`); // e.g. a sync is already running
    }
  }
  await mongoose.disconnect();
}
run().catch((e) => { console.error(e); process.exit(1); });
