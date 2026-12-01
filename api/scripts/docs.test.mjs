// Keeps the API docs honest. Needs no dependencies: it reads the route files as text.   Run: node --test scripts/docs.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { OUTPUTS } from './gen-docs.mjs';
import { endpoints } from '../docs/endpoints.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const key = (method, path) => `${method.toUpperCase()} ${path}`;
const toSpecPath = (p) => p.replace(/:(\w+)/g, '{$1}');

/** Every route registered in src/routes, as "METHOD /full/path". */
function routesInCode() {
  const index = read('src/routes/index.ts');
  const files = Object.fromEntries([...index.matchAll(/import (\w+) from '\.\/([\w.]+)'/g)].map(([, name, file]) => [name, file]));
  const out = new Set();
  for (const [, prefix, name] of index.matchAll(/api\.use\('([^']+)',\s*(\w+)\)/g)) {
    const src = read(`src/routes/${files[name]}.ts`);
    for (const [, method, p] of src.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)) out.add(key(method, toSpecPath(prefix + (p === '/' ? '' : p))));
  }
  return out;
}

const documented = new Set(endpoints.filter((e) => !e.root).map((e) => key(e.method, e.path)));

test('every route in src/routes is documented', () => {
  const missing = [...routesInCode()].filter((r) => !documented.has(r));
  assert.deepEqual(missing, [], `Add these to docs/endpoints.mjs, then run npm run docs:build:\n  ${missing.join('\n  ')}`);
});

test('nothing is documented that does not exist', () => {
  const code = routesInCode();
  const stale = [...documented].filter((r) => !code.has(r));
  assert.deepEqual(stale, [], `These are in docs/endpoints.mjs but not in src/routes:\n  ${stale.join('\n  ')}`);
});

test('the route scan found the routes (guards against a broken regex)', () => {
  assert.ok(routesInCode().size >= 40, `only found ${routesInCode().size}`);
});

test('committed docs are up to date with docs/endpoints.mjs', () => {
  for (const [file, build] of Object.entries(OUTPUTS)) {
    assert.equal(read(file), JSON.stringify(build(), null, 2) + '\n', `${file} is stale: run npm run docs:build`);
  }
});

test('every operation is explained and secured sensibly', () => {
  const spec = JSON.parse(read('docs/openapi.json'));
  for (const [path, ops] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(ops)) {
      const id = `${method.toUpperCase()} ${path}`;
      assert.ok(op.summary && op.tags?.length, `${id} needs a summary and a tag`);
      assert.ok(Object.keys(op.responses).some((c) => c.startsWith('2')), `${id} needs a success response`);
      assert.ok(Array.isArray(op.security), `${id} must say whether it needs a token`);
      if (op.security.length > 0) assert.ok(op.responses['401'], `${id} is secured but has no 401`);
    }
  }
});

test('operationIds are unique', () => {
  const ids = Object.values(JSON.parse(read('docs/openapi.json')).paths).flatMap((o) => Object.values(o).map((x) => x.operationId));
  assert.equal(new Set(ids).size, ids.length);
});

test('the Postman collection has a request for every operation, and sign-in stores the token', () => {
  const col = JSON.parse(read('postman/slirms.postman_collection.json'));
  const requests = col.item.flatMap((f) => f.item);
  assert.equal(requests.length, endpoints.length);
  const login = requests.find((r) => r.request.url.path.join('/').endsWith('auth/login'));
  assert.match(login.event[0].script.exec.join('\n'), /collectionVariables\.set\('token'/);
  assert.equal(login.request.auth.type, 'noauth');
  assert.equal(col.auth.type, 'bearer');
});

test('the Swagger UI route ships with the API', () => {
  assert.ok(readdirSync(new URL('../src/routes/', import.meta.url)).includes('docs.routes.ts'));
  assert.match(read('src/app.ts'), /app\.use\('\/docs', docs\)/);
});
