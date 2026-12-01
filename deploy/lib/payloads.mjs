#!/usr/bin/env node
// Builds the request bodies for Render's API from environment variables (so secrets never appear on a command line).
//   node payloads.mjs web     prints the body for POST /v1/services (the API)
//   node payloads.mjs cron <bills|reminders|gis>
//   node payloads.mjs env     prints the environment variables of the API as a JSON array
const e = process.env;

/** Variables set on the API. Empty values are left out entirely. */
export function apiEnv(src = e) {
  const pairs = [
    ['NODE_VERSION', '22'], ['NODE_ENV', 'production'],
    ['MONGO_URI', src.MONGO_URI], ['JWT_SECRET', src.JWT_SECRET], ['SECRETS_KEY', src.SECRETS_KEY],
    ['CLIENT_URL', src.CLIENT_URL], ['VERIFY_BASE_URL', src.VERIFY_BASE_URL],
    ['PAYSTACK_SECRET', src.PAYSTACK_SECRET], ['CLOUDINARY_URL', src.CLOUDINARY_URL],
    ['TERMII_KEY', src.TERMII_KEY], ['TERMII_SENDER_ID', src.TERMII_SENDER_ID], ['TERMII_CHANNEL', 'generic'], ['NOTIFY_CHANNELS', 'sms'],
  ];
  return pairs.filter(([, v]) => v !== undefined && String(v).trim() !== '').map(([key, value]) => ({ key, value: String(value) }));
}

const BUILD = 'npm install --include=dev && npm run build';
const common = (src) => ({
  ownerId: src.RENDER_OWNER_ID, repo: `https://github.com/${src.GITHUB_REPO}`, branch: src.GIT_BRANCH || 'main', rootDir: 'api',
});

export function webPayload(src = e) {
  return {
    type: 'web_service', name: src.RENDER_SERVICE_NAME || 'slirms-api', ...common(src), autoDeploy: 'yes',
    envVars: apiEnv(src),
    serviceDetails: {
      runtime: 'node', plan: src.RENDER_PLAN || 'free', region: src.RENDER_REGION || 'frankfurt', healthCheckPath: '/health',
      envSpecificDetails: { buildCommand: BUILD, startCommand: 'npm start' },
    },
  };
}

const CRONS = {
  bills: { suffix: 'generate-bills', schedule: '0 0 1 1 *', cmd: 'node dist/jobs/generateBills.js', keys: ['MONGO_URI', 'JWT_SECRET', 'TERMII_KEY', 'TERMII_SENDER_ID', 'CLIENT_URL', 'VERIFY_BASE_URL'] },
  reminders: { suffix: 'reminders', schedule: '0 7 * * *', cmd: 'node dist/jobs/sendReminders.js', keys: ['MONGO_URI', 'JWT_SECRET', 'TERMII_KEY', 'TERMII_SENDER_ID', 'TERMII_CHANNEL', 'CLIENT_URL', 'VERIFY_BASE_URL'] },
  gis: { suffix: 'gis-sync', schedule: '0 1 * * *', cmd: 'node dist/jobs/syncGis.js', keys: ['MONGO_URI', 'JWT_SECRET', 'SECRETS_KEY'] },
};

export function cronPayload(kind, src = e) {
  const c = CRONS[kind];
  if (!c) throw new Error(`unknown cron ${kind}`);
  const base = (src.RENDER_CRON_PREFIX || 'slirms');
  return {
    type: 'cron_job', name: `${base}-${c.suffix}`, ...common(src), autoDeploy: 'yes',
    envVars: apiEnv(src).filter((v) => ['NODE_VERSION', ...c.keys].includes(v.key)),
    serviceDetails: { runtime: 'node', plan: 'starter', region: src.RENDER_REGION || 'frankfurt', schedule: c.schedule, envSpecificDetails: { buildCommand: BUILD, startCommand: c.cmd } },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, arg] = process.argv.slice(2);
  const out = cmd === 'web' ? webPayload() : cmd === 'cron' ? cronPayload(arg) : cmd === 'env' ? apiEnv() : null;
  if (!out) { console.error('usage: payloads.mjs web | cron <bills|reminders|gis> | env'); process.exit(2); }
  process.stdout.write(JSON.stringify(out));
}
