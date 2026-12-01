import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  MONGO_URI: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  JWT_EXPIRES_IN: z.string().default('1d'),
  PAYSTACK_SECRET: z.string().optional(),
  TERMII_KEY: z.string().optional(),
  TERMII_SENDER_ID: z.string().default('SLIRMS'), // must be registered with Termii
  TERMII_CHANNEL: z.enum(['generic', 'dnd']).default('generic'), // 'dnd' reaches numbers on Do-Not-Disturb
  CLOUDINARY_URL: z.string().optional(),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  VERIFY_BASE_URL: z.string().default('http://localhost:5173/r'),
});

export const env = schema.parse(process.env);
