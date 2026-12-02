# Going live: from an empty database to citizens paying

Follow these in order. Each step says who does it and where.

## 1. Get the first admin login

There is no sign-up page: the first platform administrator (the "super admin") is created from the command line, once, against your database. Do this on your own computer.

1. **Let your computer reach the database.** In MongoDB Atlas open **Network Access** and add your current IP address (or `0.0.0.0/0` while you do this, then remove it). Copy the connection string; it is the same value as `MONGO_URI` on Render.
2. **Install:** `cd api && npm install`
3. **Load the states and LGAs** (only if the database is empty; it **erases everything** in it, so never run it on a database that has real data):
   ```bash
   MONGO_URI='<your atlas string>' JWT_SECRET='any-16-plus-characters' npm run seed -- --wipe-remote --reference-only
   ```
4. **Create the super admin.** Run this *after* the seed: the seed deletes users.
   ```bash
   MONGO_URI='<your atlas string>' JWT_SECRET='any-16-plus-characters' npm run create-admin -- you@example.org "Your Name"
   ```
   It prints a temporary password **once**. Copy it.
5. **Sign in** at `https://<your-website>/staff/login` with that email and password. You are asked to choose your own password straight away.

Forgot the super admin password, or locked out? Run step 4 again with a *different* email, sign in with that, and deactivate the old one. (Super admins do not appear on the Users page, so they cannot be reset from the website.)

## 2. Create everyone else's login

Done in the website: **Users → Add user**. The temporary password is shown once; give it to the person privately. They must replace it at first sign-in, and nothing else works for them until they do.

| Who | Can create | For |
|---|---|---|
| Super admin | State admins and officers | any state: pick it at the top of the page first |
| State admin | Officers | their own state |
| Officer | nobody | |

An officer belongs to one LGA and only ever sees that LGA's titles, bills and payments. Deactivating a person signs them out at once. **Reset** gives a new temporary password.

## 3. Set the state up (super admin)

Pick the state at the top of the console. States that are not live yet are marked "(not live)". Then in **Settings**:

1. **State settings:** name shown to citizens, due date, late-penalty rate, convenience fee, land uses. Leave **Live for citizens** off for now.
2. **Payment settings:** Paystack or Remita, the state's TSA account number, bank and bank code, and (Paystack) the subaccount code.
3. **Ground rent rates:** rent per m² and a minimum for each land use. Used when a title has no rent of its own.

## 4. Capture the land

Three ways in (details in [importing-titles.md](importing-titles.md) and [gis-sync.md](gis-sync.md)):

- **Upload titles:** a CSV, Excel, GeoJSON or zipped shapefile, matched to SLIRMS fields, previewed before saving.
- **GIS sync:** connect the state's GIS and sync on demand or nightly.
- **Titles → Add title:** one title by hand, for a title that is in neither. Any staff role can do it (officers only in their own LGA).

Then **create the bills**:

- A title added by hand, or fixed from "Needs review", gets this year's bill **immediately**.
- Titles from an upload or a sync are billed by **Settings → Bills → Generate bills** (or automatically on 1 January). It is safe to press twice: a title is never billed twice for the same year.

## 5. Switch the state on

Back in **Settings → State settings**, tick **Live for citizens** and save. The state now appears in the public dropdown.

## What citizens can do

No account or sign-in is needed. On the public site a citizen:

1. chooses their state and types the **file number** from their title document (spaces and dashes do not matter);
2. sees the title (holder's name is masked) and its bills: rent, any late penalty, the convenience fee and the total;
3. presses **Pay**, is taken to Paystack (or Remita) to pay by card or transfer, and is sent back to SLIRMS;
4. gets a **receipt** with a QR code: a PDF download and a verification page that anyone can open to confirm it is genuine.

### What must be true for a payment to work

| Needed | Where |
|---|---|
| The state is **live** | Settings → State settings |
| The title is **Active** with a rent (not "Needs review") | Titles page |
| It has a **bill** for the year | Settings → Bills (or add/fix the title by hand) |
| `PAYSTACK_SECRET` is set (use a **test** key first) | Render → Environment |
| Paystack knows your webhook address: `https://<your-api>/api/v1/webhooks/paystack` | Paystack dashboard → Settings → API Keys & Webhooks |
| `CLIENT_URL` is your website's exact address, and `VERIFY_BASE_URL` is `https://<your-website>/r` | Render → Environment |

Make one real test payment with Paystack's test key before turning on a live key.

## When something does not work

| You see | Likely cause |
|---|---|
| The state dropdown is empty or says "No state is live yet" | No state is live. Do step 5. |
| The dropdown says "Could not load states" | The website cannot reach the API: check `API_URL` on Vercel and `CLIENT_URL` on Render |
| "We could not find that title" | Wrong file number or wrong state, or the title was never captured (step 4) |
| "No bills have been issued for this title yet" | The title has no bill: Settings → Bills, or it is "Needs review" (no rent) |
| Pressing Pay shows an error | Payment settings or the Paystack key are missing or wrong |
| Paid, but no receipt appears | The Paystack webhook address is not set; the page keeps checking, and the receipt appears once the payment is confirmed |
| "No state is available for this account" (staff) | A state admin or officer whose account has no state; recreate the account from the Users page |
