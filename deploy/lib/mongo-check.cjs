// Normalises and tests a MongoDB connection string. Run with NODE_PATH pointing at api/node_modules.
//   MONGO_URI=... node mongo-check.cjs normalize   prints the URI with a database name (default "slirms") added if missing
//   MONGO_URI=... node mongo-check.cjs check       connects and prints the server version; explains the usual failures
function ensureDb(uri) {
  const m = uri.trim().match(/^(mongodb(?:\+srv)?:\/\/[^/?]*)(\/[^?]*)?(\?.*)?$/);
  if (!m) throw new Error('That does not look like a MongoDB connection string (it should start with mongodb:// or mongodb+srv://).');
  const db = (m[2] || '/').slice(1);
  return `${m[1]}/${db || 'slirms'}${m[3] || ''}`;
}
module.exports = { ensureDb };

if (require.main === module) {
  const cmd = process.argv[2];
  (async () => {
    const uri = ensureDb(process.env.MONGO_URI || '');
    if (cmd === 'normalize') return process.stdout.write(uri);
    const mongoose = require('mongoose');
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 12000 });
      const info = await mongoose.connection.db.admin().serverInfo();
      process.stdout.write(`MongoDB ${info.version}`);
      await mongoose.disconnect();
    } catch (e) {
      const m = String(e.message);
      const why = /auth|credential|bad auth/i.test(m) ? 'The username or password is wrong (special characters in a password must be URL-encoded).'
        : /ENOTFOUND|EAI_AGAIN/.test(m) ? 'The cluster address could not be found. Check the host name in the string.'
        : /timed out|ECONNREFUSED|selection/i.test(m) ? 'Could not reach the database. In Atlas, Network Access must allow your computer (and later Render).'
        : m.slice(0, 160);
      console.error(why);
      process.exit(1);
    }
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
