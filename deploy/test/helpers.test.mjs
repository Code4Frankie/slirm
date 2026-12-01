import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { apiMessage, findService, get } from '../lib/json.mjs';
import { apiEnv, cronPayload, webPayload } from '../lib/payloads.mjs';
const { ensureDb } = createRequire(import.meta.url)('../lib/mongo-check.cjs');

const src = { RENDER_OWNER_ID: 'tea-1', GITHUB_REPO: 'me/slirms', MONGO_URI: 'mongodb+srv://u:p@c.net/slirms', JWT_SECRET: 'j'.repeat(40), SECRETS_KEY: 'k', CLIENT_URL: 'https://c.vercel.app', VERIFY_BASE_URL: 'https://c.vercel.app/r', PAYSTACK_SECRET: '', TERMII_KEY: undefined };

test('the API environment leaves out empty values and sets the production basics', () => {
  const env = Object.fromEntries(apiEnv(src).map((v) => [v.key, v.value]));
  assert.equal(env.NODE_ENV, 'production');
  assert.equal(env.NODE_VERSION, '22');
  assert.equal(env.CLIENT_URL, 'https://c.vercel.app');
  assert.ok(!('PAYSTACK_SECRET' in env) && !('TERMII_KEY' in env), 'empty values must not be sent');
  assert.equal(env.NOTIFY_CHANNELS, 'sms');
});

test('web service request matches Render\'s documented shape and the render.yaml settings', () => {
  const p = webPayload(src);
  assert.deepEqual([p.type, p.name, p.ownerId, p.repo, p.branch, p.rootDir, p.autoDeploy], ['web_service', 'slirms-api', 'tea-1', 'https://github.com/me/slirms', 'main', 'api', 'yes']);
  assert.deepEqual(p.serviceDetails, { runtime: 'node', plan: 'free', region: 'frankfurt', healthCheckPath: '/health', envSpecificDetails: { buildCommand: 'npm install --include=dev && npm run build', startCommand: 'npm start' } });
  assert.ok(Array.isArray(p.envVars) && p.envVars.every((v) => v.key && typeof v.value === 'string'));
});

test('cron services run the compiled jobs and only get the variables they need', () => {
  const g = cronPayload('gis', src);
  assert.equal(g.type, 'cron_job');
  assert.equal(g.serviceDetails.envSpecificDetails.startCommand, 'node dist/jobs/syncGis.js');
  assert.deepEqual(g.envVars.map((v) => v.key).sort(), ['JWT_SECRET', 'MONGO_URI', 'NODE_VERSION', 'SECRETS_KEY']);
  assert.equal(cronPayload('bills', src).serviceDetails.schedule, '0 0 1 1 *');
  assert.throws(() => cronPayload('nope', src));
});

test('JSON helpers: paths, service lookup by name, error messages', () => {
  assert.equal(get({ service: { serviceDetails: { url: 'https://x' } } }, 'service.serviceDetails.url'), 'https://x');
  assert.equal(get({ a: [{ b: 2 }] }, 'a.0.b'), 2);
  assert.equal(get({}, 'a.b'), undefined);
  assert.equal(findService([{ service: { id: 'srv-1', name: 'other' } }, { service: { id: 'srv-2', name: 'slirms-api' } }], 'slirms-api'), 'srv-2');
  assert.equal(findService([], 'x'), undefined);
  assert.equal(apiMessage('{"message":"Unauthorized"}'), 'Unauthorized');
  assert.equal(apiMessage('not json'), 'not json');
});

test('MongoDB strings get a database name; bad strings are explained', () => {
  assert.equal(ensureDb('mongodb+srv://u:p@c.mongodb.net/?retryWrites=true'), 'mongodb+srv://u:p@c.mongodb.net/slirms?retryWrites=true');
  assert.equal(ensureDb('mongodb+srv://u:p@c.mongodb.net'), 'mongodb+srv://u:p@c.mongodb.net/slirms');
  assert.equal(ensureDb('mongodb+srv://u:p@c.mongodb.net/mydb?x=1'), 'mongodb+srv://u:p@c.mongodb.net/mydb?x=1');
  assert.equal(ensureDb('mongodb://127.0.0.1:27017/'), 'mongodb://127.0.0.1:27017/slirms');
  assert.throws(() => ensureDb('postgres://x'), /MongoDB connection string/);
});
