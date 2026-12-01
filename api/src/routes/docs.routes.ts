import { Router } from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Interactive API docs (Swagger UI) at /docs, built from docs/openapi.json (run `npm run docs:build` after changing docs/endpoints.mjs).
// Turn off with DOCS_ENABLED=false. Swagger UI's own files come from jsDelivr, pinned to one version.
const SWAGGER_UI = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14';
const router = Router();

// helmet's default policy blocks the CDN assets, so this page gets its own, still restrictive, policy
router.use((_req, res, next) => {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", `script-src 'self' ${SWAGGER_UI.split('/npm/')[0]}`, `style-src 'self' 'unsafe-inline' ${SWAGGER_UI.split('/npm/')[0]}`,
    `img-src 'self' data: ${SWAGGER_UI.split('/npm/')[0]}`, "connect-src 'self'", "font-src 'self' data:", "frame-ancestors 'none'",
  ].join('; '));
  next();
});

// src/routes and dist/routes are both two levels below the api folder
const specFile = path.resolve(__dirname, '../../docs/openapi.json');
let spec: string | null = null;
const loadSpec = () => (spec ??= readFileSync(specFile, 'utf8'));

router.get('/', (_req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>SLIRMS API docs</title>
    <link rel="stylesheet" href="${SWAGGER_UI}/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="${SWAGGER_UI}/swagger-ui-bundle.js"></script>
    <script src="/docs/init.js"></script>
  </body>
</html>`);
});

router.get('/init.js', (_req, res) => {
  res.type('js').send(`window.ui = SwaggerUIBundle({ url: '/docs/openapi.json', dom_id: '#swagger-ui', deepLinking: true, persistAuthorization: true, tryItOutEnabled: true, docExpansion: 'list' });`);
});

router.get('/openapi.json', (_req, res) => {
  res.type('json').send(loadSpec());
});

export default router;
