// A stand-in for Render's API, for testing deploy.sh without an account. Records every request.
// MOCK_DEPLOY=fail makes deploys end as build_failed. MOCK_CREATE=reject makes service creation answer 422.
import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.env.PORT || 4900), log = process.env.MOCK_LOG || '/tmp/mock-render.log';
const apiUrl = process.env.MOCK_API_URL || 'http://127.0.0.1:4100';
const services = new Map(); const deploys = new Map(); let n = 0;
fs.writeFileSync(log, '');
const rec = (o) => fs.appendFileSync(log, JSON.stringify(o) + '\n');
const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const body = raw ? JSON.parse(raw) : undefined;
    rec({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, auth: req.headers.authorization });
    if (req.headers.authorization !== 'Bearer test-key') return send(res, 401, { message: 'Unauthorized' });
    const p = u.pathname; let m;
    if (req.method === 'GET' && p === '/owners') return send(res, 200, [{ owner: { id: 'tea-test', name: 'Test Team', type: 'team' } }]);
    if (req.method === 'GET' && p === '/services') return send(res, 200, [...services.values()].filter((s) => !u.searchParams.get('name') || s.name === u.searchParams.get('name')).map((service) => ({ service })));
    if (req.method === 'POST' && p === '/services') {
      if (process.env.MOCK_CREATE === 'reject') return send(res, 422, { message: 'plan free is not available' });
      const id = `srv-${++n}`; const s = { id, name: body.name, type: body.type, serviceDetails: { url: apiUrl }, env: Object.fromEntries((body.envVars || []).map((v) => [v.key, v.value])) };
      services.set(id, s); const d = `dep-${++n}`; deploys.set(d, { polls: 0 });
      return send(res, 201, { service: s, deployId: d });
    }
    if ((m = p.match(/^\/services\/([^/]+)$/)) && req.method === 'GET') return services.has(m[1]) ? send(res, 200, services.get(m[1])) : send(res, 404, { message: 'not found' });
    if ((m = p.match(/^\/services\/([^/]+)\/env-vars\/([^/]+)$/)) && req.method === 'PUT') { const s = services.get(m[1]); if (!s) return send(res, 404, { message: 'nf' }); s.env[m[2]] = body.value; return send(res, 200, { key: m[2], value: body.value }); }
    if ((m = p.match(/^\/services\/([^/]+)\/deploys$/)) && req.method === 'POST') { const d = `dep-${++n}`; deploys.set(d, { polls: 0 }); return send(res, 201, { id: d, status: 'created' }); }
    if ((m = p.match(/^\/services\/([^/]+)\/deploys\/([^/]+)$/)) && req.method === 'GET') {
      const d = deploys.get(m[2]); if (!d) return send(res, 404, { message: 'nf' });
      d.polls++; return send(res, 200, { id: m[2], status: d.polls < 2 ? 'build_in_progress' : process.env.MOCK_DEPLOY === 'fail' ? 'build_failed' : 'live' });
    }
    return send(res, 404, { message: `no route ${req.method} ${p}` });
  });
}).listen(port, '127.0.0.1', () => console.log('mock render on', port));
