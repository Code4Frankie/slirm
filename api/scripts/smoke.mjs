#!/usr/bin/env node
// Post-deploy smoke test: does the deployed system hang together?
//   node scripts/smoke.mjs https://your-api.onrender.com https://your-web.vercel.app
// Optional (to also test staff sign-in and the dashboard):  SMOKE_EMAIL=... SMOKE_PASSWORD=...
// Read-only: it never creates or changes anything, and the webhook check sends a deliberately wrong signature.
const [api, client] = process.argv.slice(2).map((u) => u?.replace(/\/+$/, ''));
if (!api) { console.error('Usage: node scripts/smoke.mjs <api-url> [client-url]'); process.exit(2); }
let failed = 0, warned = 0;
const ok = (m) => console.log(`  \u2713 ${m}`);
const bad = (m, hint) => { failed++; console.log(`  \u2717 ${m}${hint ? `\n      -> ${hint}` : ''}`); };
const warn = (m) => { warned++; console.log(`  ! ${m}`); };
const get = async (url, init) => { const t = Date.now(); const r = await fetch(url, { ...init, signal: AbortSignal.timeout(45_000) }); r.ms = Date.now() - t; return r; };
const check = async (name, fn) => { console.log(name); try { await fn(); } catch (e) { bad(`${e.message}`, 'Is the service running? A free Render service can take ~50s to wake up: run this again.'); } };

await check('API', async () => {
  const h = await get(`${api}/health`);
  h.ok && (await h.json()).ok === true ? ok(`/health responds (${h.ms} ms${h.ms > 8000 ? ', the service was asleep' : ''})`) : bad(`/health returned ${h.status}`, 'Check the Render logs: usually MONGO_URI/JWT_SECRET missing, or Atlas is blocking Render (Network Access).');
});

let states = [];
await check('Database and reference data', async () => {
  const r = await get(`${api}/api/v1/reference/states`);
  if (!r.ok) return bad(`reference/states returned ${r.status}`, 'The API cannot read the database. Check MONGO_URI and Atlas Network Access.');
  states = await r.json();
  states.length >= 37 ? ok(`${states.length} states loaded`) : bad(`only ${states.length} states`, 'Load reference data: MONGO_URI=... npm run seed -- --wipe-remote --reference-only');
  const live = states.filter((s) => s.isActive);
  live.length ? ok(`active states: ${live.map((s) => s.code).join(', ')}`) : warn('no state is active yet (fine before you onboard one)');
  if (live[0]) {
    const l = await (await get(`${api}/api/v1/reference/states/${live[0].code}/lgas`)).json();
    l.length ? ok(`${live[0].code} has ${l.length} LGAs`) : bad(`${live[0].code} has no LGAs`);
    const t = await get(`${api}/api/v1/titles/search?state=${live[0].code}&file_no=${live[0].code}1000`);
    t.status === 200 ? ok(`demo title ${live[0].code}1000 found (demo data is loaded)`) : warn(`demo title ${live[0].code}1000 not found (expected if you loaded real data instead of the demo)`);
  }
});

if (client) {
  await check('Browser access (CORS)', async () => {
    const origin = new URL(client).origin;
    const r = await get(`${api}/api/v1/reference/states`, { headers: { Origin: origin } });
    const allowed = r.headers.get('access-control-allow-origin');
    allowed === origin ? ok(`the API accepts requests from ${origin}`) : bad(`the API does not allow ${origin} (got: ${allowed ?? 'no header'})`, 'On Render set CLIENT_URL to the client address (comma-separate several, primary first), then redeploy.');
  });
  await check('Website', async () => {
    const r = await get(`${client}/`);
    const html = await r.text();
    r.ok && /SLIRMS/.test(html) ? ok('the home page loads') : bad(`home page returned ${r.status}`, 'Vercel: root directory must be "web" (a plain static site, no framework).');
    const deep = await get(`${client}/r/SLR-XX-2026-AAAAAAAA`);
    deep.ok && /data-app="slirms"/.test(await deep.text()) ? ok('deep links work (receipt page loads on refresh)') : bad(`a deep link returned ${deep.status}`, 'web/vercel.json (the rewrite to index.html) is missing from the deployment.');
  });
}

await check('Payment webhooks', async () => {
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'smoke-test' } });
  const r = await get(`${api}/api/v1/webhooks/paystack`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paystack-signature': 'not-a-real-signature' }, body });
  r.status === 401 ? ok('the Paystack webhook is live and rejects a forged signature') : bad(`the webhook answered ${r.status} instead of 401`);
});

if (process.env.SMOKE_EMAIL && process.env.SMOKE_PASSWORD) {
  await check('Staff sign-in', async () => {
    const l = await get(`${api}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.SMOKE_EMAIL, password: process.env.SMOKE_PASSWORD }) });
    if (!l.ok) return bad(`sign-in returned ${l.status}`, l.status === 429 ? 'Locked after failed attempts: wait 15 minutes.' : 'Wrong email/password, or the account does not exist (npm run create-admin).');
    const { token, user } = await l.json();
    ok(`signed in as ${user.role}${user.mustChangePassword ? ' (temporary password: change it in the app before using other features)' : ''}`);
    const me = await get(`${api}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    me.ok ? ok('session works') : bad(`/auth/me returned ${me.status}`);
  });
}

console.log(`\n${failed ? `\u2717 ${failed} problem${failed > 1 ? 's' : ''}` : '\u2713 all checks passed'}${warned ? `, ${warned} note${warned > 1 ? 's' : ''}` : ''}`);
process.exit(failed ? 1 : 0);
