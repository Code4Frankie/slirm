// Creates the first platform administrator without any demo data.
//   MONGO_URI=... JWT_SECRET=... npm run create-admin -- you@example.org "Your Name"
// A random temporary password is printed once; the account must replace it at first sign-in.
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDb } from '../config/db';
import { User } from '../models/User';
import { generateTempPassword } from '../utils/password';

async function run() {
  const [email, ...nameParts] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new Error('Usage: npm run create-admin -- you@example.org "Your Name"');
  await connectDb();
  if (await User.exists({ email: email.toLowerCase() })) throw new Error(`There is already an account for ${email}.`);
  const temporaryPassword = generateTempPassword();
  await User.create({
    name: nameParts.join(' ').trim() || 'Platform Admin', email: email.toLowerCase(), role: 'SUPER_ADMIN',
    passwordHash: await bcrypt.hash(temporaryPassword, 12), mustChangePassword: true,
  });
  console.log(`\nCreated platform administrator ${email}\nTemporary password (shown once): ${temporaryPassword}\nYou will be asked to choose your own password at first sign-in.`);
  await mongoose.disconnect();
}
run().catch((e) => { console.error(e.message); process.exit(1); });
