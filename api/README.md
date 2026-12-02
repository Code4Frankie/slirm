# SLIRMS API

Node 22 + Express 5 + TypeScript + Mongoose. Billing, collection and reporting for state land rent. How the pieces fit: [../docs/architecture.md](../docs/architecture.md).

## Run it

```bash
cd api
cp .env.example .env        # fill MONGO_URI, JWT_SECRET, PAYSTACK_SECRET (test key), SECRETS_KEY
npm install
npm run seed                # all states and LGAs, plus demo data for 6 states
npm run dev                 # http://localhost:4000   (docs at /docs, health at /health)
```

Seeded logins (password `ChangeMe123!`): `super@slirms.test`, `admin.<code>@slirms.test`, `officer.<code>@slirms.test`, for example `admin.bn@slirms.test`. What the seed creates: [../docs/demo-data.md](../docs/demo-data.md).

For a real deployment, with no demo data, seed reference data only and create the first administrator:

```bash
npm run seed -- --reference-only
npm run create-admin -- you@example.org "Your Name"     # prints a temporary password once
```

Then run the website (`cd ../web && npm run dev`); it proxies `/api` here.

## API docs

- **Swagger UI:** http://localhost:4000/docs (try every endpoint from the browser)
- **OpenAPI file:** `/docs/openapi.json`
- **Postman:** import `postman/slirms.postman_collection.json` and `postman/slirms.postman_environment.json`

All three are generated from `docs/endpoints.mjs`. Edit that file, then `npm run docs:build`. Walkthrough and conventions: [../docs/api.md](../docs/api.md).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | start with auto-reload (`tsx watch`) |
| `npm run build` / `npm start` | compile to `dist/` and run it (what Render does) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | unit tests, the integration tests if a MongoDB is given, and the docs test |
| `npm run seed` | load reference and demo data (**erases the database**; refuses a remote one without `--wipe-remote`) |
| `npm run create-admin -- <email> "<name>"` | create a super admin with a temporary password |
| `npm run job:bills` | generate this year's bills for live states (Render cron, 1 Jan) |
| `npm run job:reminders` | send due and overdue reminders (Render cron, daily) |
| `npm run job:gis` | run nightly GIS syncs (Render cron) |
| `npm run docs:build` | regenerate `docs/openapi.json` and the Postman files |
| `npm run smoke -- <api-url> [web-url]` | check a deployment (database, CORS, deep links, webhooks) |

## Environment

`.env.example` lists every variable with comments. The ones you need first:

| Variable | Purpose |
|---|---|
| `MONGO_URI` | MongoDB connection string |
| `JWT_SECRET` | signs sign-in tokens (changing it signs everyone out) |
| `SECRETS_KEY` | encrypts stored GIS credentials (losing it makes them unreadable) |
| `CLIENT_URL` | the website's address; comma-separate several, main one first. Controls CORS, payment return pages and SMS links |
| `VERIFY_BASE_URL` | what receipt QR codes point at, e.g. `https://<website>/r` |
| `PAYSTACK_SECRET`, `REMITA_*` | payment providers (each state chooses one) |
| `TERMII_*`, `NOTIFY_CHANNELS` | SMS and WhatsApp ([../docs/notifications.md](../docs/notifications.md)) |
| `CLOUDINARY_URL` | optional archive copy of receipts |
| `DOCS_ENABLED` | set `false` to switch off `/docs` |
| `RATE_LIMIT_PER_MIN` | requests a minute per address (default 120) |

## Tests

- **Unit tests** (no database): `npm test`. Import formats, mapping, rent, penalties, adding a title by hand, payment signing, notifications, the sync planner and its safety layer, and the API docs (every route documented, generated files fresh).
- **Integration tests** drive the real API (supertest) against a real MongoDB: payments with the provider calls stubbed, webhooks and idempotency, tenant isolation, user management and lockout, imports, receipts and PDFs, notifications, and a full GIS sync against a mock ArcGIS server. They use throwaway databases and are skipped unless you point them at a MongoDB:
  ```bash
  TEST_MONGO_URI=mongodb://127.0.0.1:27017 npm test
  ```
  A local install, Docker or an Atlas free cluster all work; each suite creates and drops its own database.

Not covered by any test here, because they need real accounts: the live Paystack, Remita, Termii and Cloudinary calls, and a real state's GIS.

## More

[Going live](../docs/go-live.md) · [Importing titles](../docs/importing-titles.md) · [GIS sync](../docs/gis-sync.md) · [Payments and receipts](../docs/payments-and-receipts.md) · [Security and accounts](../docs/security-and-accounts.md) · [Notifications](../docs/notifications.md)
