# Architecture

SLIRMS is a revenue add-on for state land registries: it bills ground rent, collects it directly into the state's account, and shows revenue officials what has come in. It never issues or changes titles.

```
 citizens ──► web (static site, Vercel) ──┐
 staff    ──►                             ├──► api (Express, Render) ──► MongoDB Atlas
 Paystack / Remita (webhooks) ────────────┘            │
                                                        ├──► Paystack / Remita   (payments)
                                                        ├──► Termii              (SMS / WhatsApp)
                                                        ├──► Cloudinary          (receipt archive)
                                                        └──► a state's GIS       (title sync)
```

## Folders

```
slirms/
├── api/                    Node + Express + TypeScript + Mongoose
│   ├── src/
│   │   ├── config/         env (zod-validated), db
│   │   ├── models/         State, Lga, Title, Bill, Payment, Receipt, User, AuditLog, GisSource, ...
│   │   ├── middleware/     auth (JWT + roles), tenant (state from JWT / ?state=), errors
│   │   ├── routes/         auth, titles, bills, billing, payments, webhooks, dashboard, receipts,
│   │   │                   reference, settings, users, gis, docs (Swagger UI)
│   │   ├── services/       import (reader, mapping, rules), billing, receipts, gis/, payments/ (Paystack, Remita)
│   │   ├── jobs/           generateBills, sendReminders, syncGis  (Render cron jobs)
│   │   ├── scripts/        seed, createAdmin
│   │   └── utils/          penalty and fee calculations
│   ├── docs/               endpoints.mjs (the API contract) and the generated openapi.json
│   ├── postman/            generated Postman collection and environment
│   ├── scripts/            smoke.mjs (check a deployment), gen-docs.mjs, docs.test.mjs
│   └── samples/            example import files (CSV, GeoJSON, zipped shapefiles)
├── web/                    plain HTML, CSS and JavaScript (ES modules). No framework, no build step
│   ├── index.html, config.js, vercel.json, dev-server.mjs
│   ├── css/styles.css
│   ├── js/                 main (routes), router, api, store, ui kit, layouts, pages/
│   ├── assets/             logos
│   └── test/               unit tests, a mock API, and a browser test
├── deploy/                 guided deployment (GitHub, Atlas, Render, Vercel) and its tests
├── docs/                   these documents
├── brand/                  logo files (SVG and PNG)
├── render.yaml             Render Blueprint: API service plus cron jobs
├── DEPLOY.md               step-by-step deployment runbook
└── CHANGELOG.md
```

## Ideas the code is built around

- **Multi-tenant.** Every document carries `stateId`. Staff calls take the state from the token (a super admin picks one with `?state_id=`); citizen calls take it from `?state=BN`. State-specific rules (due date, penalty, fee, land uses, payment account) live in the `states` collection, not in code.
- **Money is stored in kobo (integers).** Convert only at the edge of the UI.
- **Penalty is computed, not stored,** until payment, when it is frozen on the bill (`utils/penalty.ts`). Simple 10% a month by default, part-months count; configurable per state.
- **Bill generation is idempotent** (unique `titleId + year`), so the cron job can be re-run safely.
- **One place decides a payment is paid** (`paymentFinalizer.ts`): ask the provider, check the amount, atomically claim `PENDING` to `SUCCESS`, mark the bill paid, issue the receipt. Webhooks and the status page both call it. See [payments-and-receipts.md](payments-and-receipts.md).
- **Role, state and active status are read from the database on every request,** not trusted from the token, so deactivating someone takes effect at once. See [security-and-accounts.md](security-and-accounts.md).
- **The API never trusts the GIS or an upload blindly:** it flags what it cannot work out (`NEEDS_REVIEW`) and does not bill those titles. See [importing-titles.md](importing-titles.md) and [gis-sync.md](gis-sync.md).

## The website (`web/`)

The website is deliberately small and dependency-free: a handful of ES modules the browser loads directly.

- **Routing.** `js/main.js` holds the route table; `js/router.js` matches paths with the History API and turns clicks on internal links into navigation without a reload. Because the URLs are real paths (`/r/SLR-BN-2026-A1B2C3D4`, `/payment/callback`), payment providers and receipt QR codes can link straight to a page. The host (Vercel's `vercel.json`, or `dev-server.mjs` locally) serves `index.html` for any path that is not a file.
- **Pages** are functions in `js/pages/` that return DOM nodes. Public pages use the public layout; everything under `/staff` uses the console layout and requires sign-in.
- **Building the DOM.** `js/dom.js` provides `h(tag, props, ...children)`. Text is always inserted as text nodes, never as HTML, so data from the API cannot inject markup.
- **Session.** `js/store.js` keeps the token and user in `localStorage` and announces changes; `js/api.js` is the only code that talks to the API. A 401 signs the user out; a `PASSWORD_CHANGE_REQUIRED` answer sends them to the account page.
- **Configuration.** `config.js` sets `API_URL`. Empty in development (the dev server proxies `/api`); on Vercel `build-config.mjs` rewrites it from the `API_URL` environment variable.
- **Styling.** One stylesheet, `css/styles.css`: tokens, base, components, then utility classes last so they win over components.
