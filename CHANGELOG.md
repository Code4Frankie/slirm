# Changelog

## 0.2.1

### Changed
- **The website font is Verdana** everywhere (headings, body, buttons). Google Fonts is no longer loaded, so pages make no third-party font requests. Verdana is on Windows, macOS, iOS and Android; other systems fall back to Geneva or DejaVu Sans, which have very similar letter widths.
- **Footer on every page** (public site and staff console): "SLIRMS by FrankieCode Solutions" linked to www.frankiecode.org.ng, with all of FrankieCode's published contact details: calls, WhatsApp, email, website, business hours, and registration number (RC 7172739).

### Added
- A WhatsApp icon and a "Chat on WhatsApp" button in the footer that open a chat with FrankieCode (the message "Hello FrankieCode Solutions, I am contacting you about SLIRMS." is pre-filled).
- `web/js/brand.js`: FrankieCode's details in one place, so changing a number or address is a one-file edit.
- Browser-test checks for the footer content, its links, the font, and the absence of Google Fonts requests.

## 0.2.0

Restructured to match the layout of [farmaslog](https://github.com/Code4Frankie/farmaslog): an `api/` and a `web/` folder, `docs/`, a changelog, Swagger and Postman.

### Changed
- `server/` is now `api/` and `client/` is now `web/`. Render (`rootDir: api`), the deploy scripts, their tests and the smoke test are updated. **Vercel's Root Directory must now be `web`**, and its framework preset **Other**.
- **The website is plain HTML, CSS and JavaScript** instead of React, Vite and Tailwind. Same pages, same URLs, same behaviour (so payment callbacks, receipt QR codes and SMS links keep working), with no framework, bundler or build step. Charts are inline SVG; icons are inline SVG.
- On Vercel the API address is now set with the `API_URL` environment variable (previously `VITE_API_URL`); `web/build-config.mjs` writes it into `config.js` at deploy time.
- Package names are `slirms-api` and `slirms-web`.
- The long README is split: a short root README, `api/README.md`, `web/README.md`, and guides in `docs/` (content moved, not rewritten).

### Added
- **Swagger UI at `/docs`** and the OpenAPI file at `/docs/openapi.json` (switch off with `DOCS_ENABLED=false`).
- **Postman collection and environment** in `api/postman/`. Sign-in stores the token for the other requests.
- `api/docs/endpoints.mjs` as the single description of the API; `npm run docs:build` generates the OpenAPI and Postman files from it, and a test fails when a route is undocumented, a documented route no longer exists, or the generated files are stale.
- `web/dev-server.mjs`: zero-dependency dev server (deep-link fallback, `/api` proxy).
- `web/test/`: unit tests, a mock API (`npm run dev:mock`) and a Chromium test that walks every page and flow.
- `docs/`: architecture, API guide, and the feature guides.

## 0.1.0

First complete build: models and indexes, auth and user management, tenant scoping, penalty and fee logic, bill generation, citizen search / bills / payment (Paystack and Remita, idempotent finalisation), receipts (QR, PDF, Cloudinary archive), GIS-tolerant title import, direct GIS sync, rent rate card, IGR dashboard, defaulters list, title review and edit, SMS and WhatsApp notifications, payment settings, the staff console, and the guided deployment tooling.
