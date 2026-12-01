# Using the API

## Interactive docs (Swagger UI)

Start the API and open **http://localhost:4000/docs**. On a deployment it is `https://<your-api>/docs`.

1. Find **Auth → Sign in**, press **Try it out**, and execute it with a seeded login (for example `admin.bn@slirms.test`). Copy the `token` from the response.
2. Press **Authorize** at the top and paste the token. It is remembered across page reloads.
3. Every staff endpoint can now be tried from the page.

Signed in as the super admin (`super@slirms.test`) you have no state of your own: add `state_id` (from `GET /reference/states`) to staff calls. Citizen endpoints are public and take `state=BN`.

The raw OpenAPI file is at `/docs/openapi.json` and can be fed to any OpenAPI tool (client generators, Insomnia, Stoplight). To switch the docs off on a deployment set `DOCS_ENABLED=false`.

## Postman

Import both files from `api/postman/`:

- `slirms.postman_collection.json`: one folder per area, with example bodies.
- `slirms.postman_environment.json`: `baseUrl` (default `http://localhost:4000`), `stateCode`, `stateId`, `token`.

Choose the environment, run **Auth → Sign in**, and every other request is authorised automatically (the sign-in request stores the token).

## Conventions

- Base path `/api/v1`. `GET /health` (outside the base path) answers `{ "ok": true }`.
- JSON in, JSON out. Errors are `{ "error": "what went wrong" }` with the matching status. A signed-in user who must change their password gets `403` with `"code": "PASSWORD_CHANGE_REQUIRED"` on everything except `/auth/me` and `/auth/change-password`.
- Amounts are integers in **kobo**.
- Lists take `page` and `limit` (1 to 100, default 25) and answer `{ total, limit, items }`.
- Rate limit: 120 requests a minute per address (`RATE_LIMIT_PER_MIN`).
- Roles: `SUPER_ADMIN` (platform), `STATE_ADMIN`, `OFFICER` (one LGA). Each endpoint's description says who may call it.

## Keeping the docs true

The contract lives in **one file**, `api/docs/endpoints.mjs`. After adding or changing a route:

```bash
cd api
# edit docs/endpoints.mjs
npm run docs:build     # regenerates docs/openapi.json and the Postman files
npm test               # fails if a route is undocumented, a documented route is gone, or the generated files are stale
```
