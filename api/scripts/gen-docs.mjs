// Generates docs/openapi.json and the Postman collection from docs/endpoints.mjs.   Run: npm run docs:build
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { endpoints, tags } from '../docs/endpoints.mjs';

export const VERSION = '0.2.0';
const ROLES = { public: 'No sign-in needed.', any: 'Any signed-in user (works while a password change is pending).', staff: 'Signed in: SUPER_ADMIN, STATE_ADMIN or OFFICER.', admin: 'Signed in: SUPER_ADMIN or STATE_ADMIN.', super: 'Signed in: SUPER_ADMIN (the platform administrator) only.' };
const opId = (e) => e.method + e.path.replace(/\{(\w+)\}/g, '_$1').replace(/[^A-Za-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/_$/, '');

// ---------------- OpenAPI ----------------
const param = (where) => ([name, type, description, extra = {}]) => ({
  name, in: where, required: where === 'path' ? true : !!extra.required, description,
  schema: { type: type === 'file' ? 'string' : type, ...(extra.enum ? { enum: extra.enum } : {}), ...(extra.default !== undefined ? { default: extra.default } : {}) },
  ...(extra.example !== undefined ? { example: extra.example } : {}),
});
// path params are written as [name, description, example] (type is always string)
const pathParam = ([name, description, example]) => ({ name, in: 'path', required: true, description, schema: { type: 'string' }, example });

function tenantParams(e) {
  if (e.tenant === 'state') return [{ name: 'state', in: 'query', required: true, description: 'State code, e.g. BN. The state must be live for citizens.', schema: { type: 'string' }, example: 'BN' }];
  if (e.tenant === 'staff') return [{ name: 'state_id', in: 'query', required: false, description: 'Required only when signed in as SUPER_ADMIN, who chooses which state to act on. Everyone else is limited to their own state.', schema: { type: 'string' } }];
  return [];
}

function operation(e) {
  const secured = e.auth !== 'public';
  const body = e.body && { required: true, content: { 'application/json': { schema: { type: 'object', ...(e.body.required ? { required: e.body.required } : {}), properties: e.body.properties }, ...(e.body.example !== undefined ? { example: e.body.example } : {}) } } };
  const multipart = e.multipart && { required: true, content: { 'multipart/form-data': { schema: { type: 'object', properties: Object.fromEntries(e.multipart.map(([n, t, d]) => [n, t === 'file' ? { type: 'string', format: 'binary', description: d } : { type: 'string', description: d }])) } } } };
  const ok = String(e.status ?? 200);
  const okContent = e.binary ? { [e.binary]: { schema: { type: 'string', format: 'binary' } } } : { 'application/json': { example: e.example } };
  const responses = { [ok]: { description: ok === '201' ? 'Created' : ok === '202' ? 'Accepted' : 'OK', content: okContent } };
  const err = (d) => ({ description: d, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });
  if (e.body || e.multipart || e.query || e.tenant) responses['400'] = err('Invalid input. `error` says what to fix.');
  if (secured) { responses['401'] = err('Missing, expired or revoked token.'); if (e.auth !== 'any') responses['403'] = err('Your role cannot do this, or a password change is required first.'); }
  if (/\{|\/search|status|verify/.test(e.path)) responses['404'] = err('Not found.');
  return {
    tags: [e.tag], summary: e.summary, operationId: opId(e),
    description: [e.description, `**Access:** ${ROLES[e.auth]}`].filter(Boolean).join('\n\n'),
    ...(secured ? { security: [{ bearerAuth: [] }] } : { security: [] }),
    parameters: [...(e.pathParams ?? []).map(pathParam), ...tenantParams(e), ...(e.query ?? []).map(param('query'))],
    ...(body ? { requestBody: body } : multipart ? { requestBody: multipart } : {}),
    responses,
    ...(e.root ? { servers: [{ url: '/' }] } : {}),
  };
}

export function buildOpenApi() {
  const paths = {};
  for (const e of endpoints) (paths[e.path] ??= {})[e.method] = operation(e);
  return {
    openapi: '3.0.3',
    info: {
      title: 'SLIRMS API', version: VERSION,
      description: [
        'State Land Information & Revenue Management System: billing and collection of land rent.',
        '',
        '**Amounts** are integers in **kobo** (₦1 = 100 kobo).',
        '**Errors** are `{ "error": "message" }` with a matching HTTP status.',
        '**Staff calls** need `Authorization: Bearer <token>` from `POST /auth/login`. Use **Authorize** above, then **Try it out**.',
        '**Citizen calls** are public and take `?state=<code>` (for example `BN`).',
        '**Super admins** pass `?state_id=<id>` on staff calls to choose the state.',
        '**Rate limit:** 120 requests a minute per address.',
      ].join('\n'),
    },
    servers: [{ url: '/api/v1', description: 'This server' }],
    tags: tags.map(([name, description]) => ({ name, description })),
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Token from `POST /auth/login`.' } },
      schemas: { Error: { type: 'object', required: ['error'], properties: { error: { type: 'string', example: 'Title not found' }, code: { type: 'string', example: 'PASSWORD_CHANGE_REQUIRED' } } } },
    },
  };
}

// ---------------- Postman ----------------
const urlOf = (e) => {
  const path = e.path.replace(/\{(\w+)\}/g, (_, n) => `:${n}`).split('/').filter(Boolean);
  const pathParams = e.pathParams ?? [];
  const query = [
    ...(e.tenant === 'state' ? [{ key: 'state', value: '{{stateCode}}', description: 'State code' }] : []),
    ...(e.tenant === 'staff' ? [{ key: 'state_id', value: '{{stateId}}', description: 'SUPER_ADMIN only: which state to act on', disabled: true }] : []),
    ...(e.query ?? []).map(([key, , description, x = {}]) => ({ key, value: String(x.example ?? x.default ?? ''), description, disabled: !x.required })),
  ];
  const base = e.root ? '{{baseUrl}}' : '{{baseUrl}}/api/v1';
  const q = query.filter((x) => !x.disabled).map((x) => `${x.key}=${x.value}`).join('&');
  return {
    raw: `${base}/${path.join('/')}${q ? `?${q}` : ''}`, host: ['{{baseUrl}}'], path: [...(e.root ? [] : ['api', 'v1']), ...path],
    variable: pathParams.map(([key, description, value]) => ({ key, value, description })), query,
  };
};

function request(e) {
  const item = {
    name: `${e.summary}`,
    request: {
      method: e.method.toUpperCase(), description: [e.description, `Access: ${ROLES[e.auth]}`].filter(Boolean).join('\n\n'),
      header: e.body ? [{ key: 'Content-Type', value: 'application/json' }] : [],
      url: urlOf(e),
      ...(e.auth === 'public' ? { auth: { type: 'noauth' } } : {}),
      ...(e.body ? { body: { mode: 'raw', raw: JSON.stringify(e.body.example ?? {}, null, 2), options: { raw: { language: 'json' } } } }
        : e.multipart ? { body: { mode: 'formdata', formdata: e.multipart.map(([key, type, description]) => (type === 'file' ? { key, type: 'file', src: [], description } : { key, type: 'text', value: '', description, disabled: key !== 'mapping' ? key === 'save_mapping_as' : false })) } } : {}),
    },
    response: [],
  };
  if (e.test) item.event = [{ listen: 'test', script: { type: 'text/javascript', exec: e.test.split('\n') } }];
  return item;
}

export function buildPostman() {
  return {
    info: {
      name: 'SLIRMS API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      description: 'Generated from api/docs/endpoints.mjs. Run **Auth → Sign in** first: it stores the token. Import slirms.postman_environment.json for the variables.',
    },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
    variable: [{ key: 'baseUrl', value: 'http://localhost:4000' }, { key: 'token', value: '' }, { key: 'stateCode', value: 'BN' }, { key: 'stateId', value: '' }],
    item: tags.map(([name]) => ({ name, item: endpoints.filter((e) => e.tag === name).map(request) })).filter((f) => f.item.length > 0),
  };
}

export function buildPostmanEnvironment() {
  return { id: 'slirms-local', name: 'SLIRMS (local)', _postman_variable_scope: 'environment', values: [
    { key: 'baseUrl', value: 'http://localhost:4000', type: 'default', enabled: true },
    { key: 'token', value: '', type: 'secret', enabled: true },
    { key: 'stateCode', value: 'BN', type: 'default', enabled: true },
    { key: 'stateId', value: '', type: 'default', enabled: true },
  ] };
}

export const OUTPUTS = {
  'docs/openapi.json': buildOpenApi, 'postman/slirms.postman_collection.json': buildPostman, 'postman/slirms.postman_environment.json': buildPostmanEnvironment,
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url);
  mkdirSync(new URL('postman/', root), { recursive: true });
  for (const [file, build] of Object.entries(OUTPUTS)) { writeFileSync(new URL(file, root), JSON.stringify(build(), null, 2) + '\n'); console.log(`wrote ${file}`); }
}
