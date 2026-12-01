// Run by the Render Cron Job (Jan 1) or manually: npm run job:bills -- 2027
// Only bills states with isActive = true.
import mongoose from 'mongoose';
import { connectDb } from '../config/db';
import { State } from '../models/State';
import { generateBillsForState } from '../services/billGeneration.service';
import { notifyBillsGenerated } from '../services/notifications.service';

async function run() {
  await connectDb();
  const year = Number(process.argv[2]) || new Date().getUTCFullYear();
  for (const state of await State.find({ isActive: true }).lean()) {
    const created = await generateBillsForState(state, year);
    console.log(`[${state.code}] ${year}: ${created} new bills`);
    console.log(`[${state.code}] bill notifications:`, await notifyBillsGenerated(state, year));
  }
  await mongoose.disconnect();
}

run().catch((e) => { console.error(e); process.exit(1); });
