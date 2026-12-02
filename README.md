# SLIRMS: State Land Information & Revenue Management System

Revenue add-on for state land registries: bill ground rent, collect it directly into the state's account, and give revenue officials a live view of what has come in. Citizens look up their title, pay online and get a receipt with a QR code anyone can verify. Multi-tenant: every state's rules live in data, not code.

**Deploying?** Run `bash deploy/deploy.sh all` in the VS Code terminal (guided), or read [DEPLOY.md](DEPLOY.md).

| Part | What it is | Where |
|---|---|---|
| **API** | Node 22, Express 5, TypeScript, MongoDB. Swagger docs at `/docs`, Postman collection included | [`api/`](api/README.md) |
| **Web** | Plain HTML, CSS and JavaScript: landing, citizen pay and verify, staff console. No build step | [`web/`](web/README.md) |
| **Deploy** | One guided script: GitHub, Atlas, Render, Vercel | [`deploy/`](DEPLOY.md) |
| **Docs** | Architecture, importing titles, GIS sync, payments, security | [`docs/`](docs/) |

```
slirms/
├── api/          Express API, API docs (docs/), Postman (postman/), samples, smoke test
├── web/          the website (static files) with its dev server and tests
├── deploy/       guided deployment and its tests
├── docs/         architecture and feature guides
├── brand/        logos
├── render.yaml   Render Blueprint (API service and cron jobs)
├── DEPLOY.md     deployment runbook
└── CHANGELOG.md
```

## Quick start

You need Node 22 or newer and a MongoDB (a free Atlas cluster is fine).

```bash
# 1. API
cd api
cp .env.example .env          # set MONGO_URI, JWT_SECRET, SECRETS_KEY (and a Paystack test key to take payments)
npm install
npm run seed                  # reference data for every state and LGA, plus demo data
npm run dev                   # http://localhost:4000   docs: http://localhost:4000/docs

# 2. Website (second terminal)
cd web
npm run dev                   # http://localhost:5173   proxies /api to the API
```

Seeded logins, password `ChangeMe123!`: `super@slirms.test`, `admin.bn@slirms.test`, `officer.bn@slirms.test` (Benue; the other demo states are `ns`, `en`, `pl`, `cr`, `rv`).

Try it: sign in at `/staff/login`, open **Defaulters**, copy a file number, then go to the home page, choose the state and enter it.

No database yet? `cd web && npm run dev:mock` starts a stand-in API with fixed demo data, enough to click through the whole website.

## API docs

`http://localhost:4000/docs` is an interactive Swagger UI: sign in, press **Authorize**, and try any endpoint. Or import `api/postman/` into Postman. Both are generated from one file, `api/docs/endpoints.mjs`, and a test fails if they drift from the code. See [docs/api.md](docs/api.md).

## Tests

```bash
cd api && npm test            # unit tests + docs check (integration tests too if TEST_MONGO_URI is set)
cd web && npm test            # unit tests
cd web && npm run test:browser   # real-browser run of every page (needs Playwright)
bash deploy/test/e2e.sh       # the whole deployment flow against stand-ins for Render and Vercel
```

## Documentation

- [Architecture](docs/architecture.md): how the pieces fit, and the ideas the code is built around
- [Using the API](docs/api.md): Swagger, Postman, conventions
- [Going live](docs/go-live.md): admin logins, setting a state up, and what citizens need to pay
- [Importing titles](docs/importing-titles.md) and [GIS sync](docs/gis-sync.md)
- [Payments and receipts](docs/payments-and-receipts.md)
- [Staff accounts and security](docs/security-and-accounts.md)
- [Notifications](docs/notifications.md)
- [Demo data](docs/demo-data.md)
- [Deploying](DEPLOY.md) · [Changelog](CHANGELOG.md)

## Status

Everything in the original brief is built; see the [changelog](CHANGELOG.md). What still needs testing with real credentials: Paystack, Remita (demo environment first), Termii (sender ID, WhatsApp templates), Cloudinary, and the first real state's GIS (its layer address, authentication and column names are unknown until connected).
