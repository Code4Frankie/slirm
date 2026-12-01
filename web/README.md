# SLIRMS web

The SLIRMS website: the public landing page, the citizen pay and verify pages, and the staff console. Plain **HTML, CSS and JavaScript** (ES modules). There is no framework, no bundler and no build step: the browser loads the files as they are.

## Run it

You need Node 22 or newer (only for the small dev server and the tests; the site itself needs nothing).

```bash
cd web
npm run dev          # http://localhost:5173
```

The dev server serves this folder and proxies `/api` to the API on `http://localhost:4000` (change with `API_PROXY`), so there is no CORS setup. Start the API first (see [../api/README.md](../api/README.md)), or work without it:

```bash
npm run dev:mock     # a stand-in API with fixed demo data on :4000
```

Mock sign-ins (any password): `super@slirms.test`, `admin.bn@slirms.test`, `officer.bn@slirms.test`, and `new@slirms.test` (has a temporary password).

## Structure

```
web/
├── index.html            the one page; loads config.js and js/main.js
├── config.js             API_URL (empty in development)
├── css/styles.css
├── assets/               logos
├── js/
│   ├── main.js           routes and the render loop
│   ├── router.js         History API router
│   ├── api.js            the only code that calls the API
│   ├── store.js          staff session (localStorage)
│   ├── scope.js          which state staff are looking at; cached states/LGAs
│   ├── dom.js            h() element builder
│   ├── ui.js             Button, Card, Table, Pager, Modal, Field, Alert, ...
│   ├── icons.js          inline SVG icons
│   ├── layouts.js        public layout, staff console layout, and the footer
│   ├── brand.js          FrankieCode's contact details (shown in the footer): edit them here
│   ├── format.js, mapping.js, mapping-editor.js, password.js
│   └── pages/            landing, pay, payment-callback, verify-receipt, staff/*
├── dev-server.mjs        static server + /api proxy (development only)
├── build-config.mjs      writes config.js from API_URL (runs on Vercel)
├── vercel.json           rewrites every path to index.html; build step; security headers
└── test/                 unit tests, mock-api.mjs, browser.mjs
```

| URL | Page |
|---|---|
| `/` | landing page and bill lookup |
| `/pay` | find a title, see bills, pay |
| `/payment/callback` | where the payment provider returns the payer (polls until the receipt exists) |
| `/verify`, `/r/:receiptNo` | verify a receipt (the receipt QR code opens `/r/...`) |
| `/staff/login` | staff sign-in |
| `/staff` | dashboard |
| `/staff/defaulters`, `/titles`, `/payments`, `/upload`, `/gis`, `/settings`, `/users`, `/account` | console pages |

These URLs are part of the contract with the API and the payment providers (callback address, QR codes, SMS links), so keep them stable.

## Look and feel

The font is Verdana (`--font-sans` and `--font-display` in `css/styles.css`); no web fonts are downloaded. The footer's company name, phone, WhatsApp number, email, website and hours all come from `js/brand.js`.

## Tests

```bash
npm test                 # unit tests: formatting, password rule, mapping, router, dev-server safety
npm run test:browser     # drives the real site in Chromium against the mock API (needs Playwright)
```

The browser test walks every page and flow (pay, callback polling, receipt verification, sign-in, forced password change, every console page, the upload wizard, the GIS editor, the mobile menu) and fails on any console error. Playwright is not a dependency of the project; install it once with `npm i -g playwright && npx playwright install chromium`, or point `PLAYWRIGHT_MODULE_DIR` at a folder that contains `node_modules/playwright`. Set `SHOTS_DIR=/some/folder` to save screenshots.

## Deploying

Vercel, **Root Directory `web`**, framework preset **Other**. Set the environment variable `API_URL` to the API's address (no trailing slash). `vercel.json` runs `node build-config.mjs` to write it into `config.js`, and rewrites every path to `index.html` so deep links such as `/r/SLR-...` work after a refresh. `deploy/deploy.sh` does all of this for you; the full runbook is [../DEPLOY.md](../DEPLOY.md).

## Adding a page

1. Create `js/pages/my-page.js` with `export default function MyPage(ctx) { return h('div', ...) }` (it may be `async`). `ctx` has `params`, `query`, `navigate`, `scope`, `onCleanup(fn)` for timers, and `alive()`.
2. Add a line to the route table in `js/main.js` (`layout: 'public'` or `'staff'`).
3. For a staff page, add it to `NAV` in `js/layouts.js`.
