import dns from 'node:dns';

// Local-only DNS workaround so mongodb+srv:// lookups work on restrictive networks
if (process.env.NODE_ENV !== 'production') {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
}

import mongoose from 'mongoose';
import { env } from './env';

export async function connectDb() {
  mongoose.set('strictQuery', true);
  await mongoose.connect(env.MONGO_URI);
  console.log('MongoDB connected');
}