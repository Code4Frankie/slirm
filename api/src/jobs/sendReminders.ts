// Daily Render Cron Job: node dist/jobs/sendReminders.js   (or: npm run job:reminders)
import mongoose from 'mongoose';
import { connectDb } from '../config/db';
import { runReminders } from '../services/notifications.service';

async function run() {
  await connectDb();
  console.log('Reminders:', await runReminders());
  await mongoose.disconnect();
}
run().catch((e) => { console.error(e); process.exit(1); });
