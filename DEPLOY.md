# Deploying SLIRMS

## Fast path: from the VS Code terminal

Open the project folder in VS Code and run, in its terminal:

```bash
bash deploy/deploy.sh all
```

(or **Terminal, Run Task, "SLIRMS deploy: everything (guided)"**; every step is also its own task). It asks questions and does the work:
**push to GitHub, test your database, create and deploy the API on Render, load data, deploy the website on Vercel, connect the two, and check the result.**
It can be run again at any time: answers are saved and never asked twice, existing services are updated rather than duplicated, and loading data always asks you to type `ERASE` first.

**You do these once, in a browser, because no tool can do them for you:**
1. Create free accounts: GitHub, MongoDB Atlas, Render, Vercel (and Paystack for payments).
2. **Atlas:** create a free M0 cluster, add a database user, allow network access (see step 2 below), and copy the connection string. The script asks for it and tests it.
3. **Render:** connect your GitHub account (Account Settings, GitHub) and include the repository, so Render may read it. Create an API key at https://dashboard.render.com/u/settings#api-keys. The script asks for it.
4. **Paystack:** after the script finishes it prints the webhook address to paste into Paystack's dashboard (Paystack offers no way to set it from outside).

**On Windows:** run it in *Git Bash* or *WSL* (the scripts are bash). In VS Code choose Terminal, New Terminal, and pick Git Bash from the drop-down.

| Command | What it does |
|---|---|
| `bash deploy/deploy.sh all` | everything, in order |
| `bash deploy/deploy.sh status` | what is configured and the latest deploy |
| `bash deploy/deploy.sh redeploy` | after you change code: push, redeploy API and website, check |
| `bash deploy/deploy.sh data` | load or reload data (**erases the database**) |
| `bash deploy/deploy.sh smoke` | check the live deployment again |
| `bash deploy/deploy.sh forget PAYSTACK_SECRET` | clear one saved setting so it is asked again (for example when you move from test to live keys) |

**Your secrets** (Render key, database string, generated secrets) are kept in `deploy/.deploy.env`: readable only by you, excluded from git, never printed. Back that file up (losing `SECRETS_KEY` makes stored GIS passwords unreadable) and revoke the Render and Vercel tokens when you no longer need them.

**How this was tested:** the whole flow runs against a stand-in for Render's API, a stand-in for the Vercel CLI, a local GitHub, a real MongoDB, and the real compiled API and website (`bash deploy/test/e2e.sh`, 30 checks, including failures such as a wrong key or a failed build). The Render and Vercel calls follow their published documentation but have not been run against the real services, so the first real run may show a difference. If Render or Vercel refuses something, the script prints their message and what to try.

The rest of this file is the same process done by hand, and a reference for each step.

---

The API runs on **Render**, the website on **Vercel**, the data on **MongoDB Atlas**. About 45 minutes the first time. Do the steps in order.

You need free accounts on: GitHub, MongoDB Atlas, Render, Vercel, and Paystack (test mode). Optional later: Termii (SMS), Cloudinary (receipt archive), Remita (demo).

---

## 1. Put the code on GitHub
```bash
unzip slirms-scaffold.zip -d slirms && cd slirms
git init && git add . && git commit -m "SLIRMS"
git branch -M main
# create an EMPTY PRIVATE repository on github.com, then:
git remote add origin https://github.com/<you>/slirms.git
git push -u origin main
```

## 2. Database (MongoDB Atlas)
1. Create a free **M0** cluster.
2. **Database Access**: add a user with a strong password (role: read and write to any database).
3. **Network Access**: for a first demo add `0.0.0.0/0`. This leaves the password as the only protection, so tighten it before real data: replace it with Render's outbound IP addresses (Render dashboard, your service, Connect, Outbound).
4. **Connect, Drivers**: copy the connection string and put the database name before the `?`:
   `mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/slirms?retryWrites=true&w=majority`
   (URL-encode special characters in the password.)

> The free M0 tier has no scheduled backups. Before holding real data, use a paid tier or take regular `mongodump` backups.

## 3. Make two secrets
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"      # SECRETS_KEY
```
Keep them somewhere safe. Changing `JWT_SECRET` signs everyone out. Losing `SECRETS_KEY` makes stored GIS credentials unreadable (they would have to be re-entered).

## 4. The API on Render
Render dashboard, **New, Blueprint**, pick the repository. Render reads `render.yaml` and asks for the secret values:

| Variable | Value |
|---|---|
| `MONGO_URI` | the Atlas string from step 2 |
| `JWT_SECRET`, `SECRETS_KEY` | from step 3 |
| `PAYSTACK_SECRET` | Paystack **test** secret key (`sk_test_...`), see step 8 |
| `CLIENT_URL`, `VERIFY_BASE_URL` | put `https://placeholder.example` for now; fixed in step 7 |
| `CLOUDINARY_URL`, `TERMII_KEY`, `TERMII_SENDER_ID` | leave empty for now (no archive copy, no SMS) |

Notes:
- The three **cron** services in `render.yaml` are billed separately by Render. For a first demo you may delete them from the file (bill generation also has a button in the app; the reminder and GIS jobs can be run from your laptop with `npm run job:reminders` / `job:gis`).
- The free web service **sleeps when idle**: the first request takes about a minute, and a payment notification arriving while it sleeps can be delayed. The payer's return page re-checks the payment itself, so nothing is lost, but use a paid plan for real use.
- When it is live, open `https://<your-api>.onrender.com/health`. You should see `{"ok":true}`.

## 5. Load data (from your own computer)
```bash
cd api && npm install
```
**For a demo** (about 3,000 fake titles in six states, with bills and payments):
```bash
MONGO_URI='<atlas string>' JWT_SECRET='any-16-plus-characters' SEED_PASSWORD='<choose a strong password>' \
  npm run seed -- --wipe-remote
```
Creates `super@slirms.test`, `admin.bn@slirms.test`, `officer.bn@slirms.test` (and the same for the other demo states `ns`, `en`, `pl`, `cr`, `rv`), all with the `SEED_PASSWORD`.

**For a real deployment** (all 36 states and the FCT with their 774 LGAs, no demo data, no accounts):
```bash
MONGO_URI='<atlas string>' JWT_SECRET='any-16-plus-characters' npm run seed -- --wipe-remote --reference-only
MONGO_URI='<atlas string>' JWT_SECRET='any-16-plus-characters' npm run create-admin -- you@yourdomain.org "Your Name"
```
The second command prints a temporary password once; you choose your own at first sign-in.

> `seed` **erases every collection** in that database. It refuses a remote database unless you add `--wipe-remote`, and refuses the public demo password on a remote database. On Windows PowerShell set variables first: `$env:MONGO_URI='...'; $env:JWT_SECRET='...'; npm run seed -- --wipe-remote`.

## 6. The website on Vercel
**Add New, Project**, import the repository, then:
- **Root Directory:** `web`
- **Framework Preset:** Other (the site is plain static files; `vercel.json` supplies the build step and the rewrites)
- **Environment Variable:** `API_URL` = `https://<your-api>.onrender.com` (no trailing slash)

Deploy, and note the address (for example `https://slirms-xxxx.vercel.app`). A custom domain can be added under Settings, Domains.

## 7. Connect them
Back in Render, on the API service, Environment:
- `CLIENT_URL` = your website address. Several are allowed, comma-separated, **main one first**: `https://slirms.yourdomain.org,https://slirms-xxxx.vercel.app`
- `VERIFY_BASE_URL` = `https://<your website>/r`

Save (Render redeploys). `CLIENT_URL` controls which websites may call the API, where payers return after paying, and the links in SMS messages.

## 8. Paystack (test mode)
Paystack dashboard, switch to **Test mode**, Settings, API Keys & Webhooks:
- copy the test **secret key** into Render's `PAYSTACK_SECRET`;
- set the **Test Webhook URL** to `https://<your-api>.onrender.com/api/v1/webhooks/paystack`.

## 9. Check it
```bash
cd api
node scripts/smoke.mjs https://<your-api>.onrender.com https://<your-website>
# to also test staff sign-in:  SMOKE_EMAIL=... SMOKE_PASSWORD=... node scripts/smoke.mjs ...
```
It checks the API, the database, reference data, browser access (CORS), deep links on the website, and that the payment webhook is live and rejects forged calls. Anything marked with a cross prints what to fix. The API's interactive docs are at `https://<your-api>.onrender.com/docs`.

## 10. A ten-minute walkthrough (demo data)
1. Staff sign-in at `/staff/login`, **Defaulters**: copy a file number with an unpaid bill.
2. On the home page choose the state, enter that file number, **Pay**, and complete the payment with one of **Paystack's test cards** (see their documentation).
3. You return to the site and the receipt appears. Open the PDF, then follow the QR code or `/verify`.
4. Back in the console: **Payments** lists it, the **Dashboard** has moved.

If step 3 hangs on "Confirming your payment", the webhook address in step 8 is wrong or `PAYSTACK_SECRET` does not match the mode (test vs live).

---

## Going live for a real state (for example Nasarawa)
1. Seed with `--reference-only`, create your admin, sign in, change the password.
2. **Settings, State settings** (pick the state at top left; states that are not live yet show "(not live)"): name, due date, penalty, fee. Leave **Live for citizens** off for now.
3. **Settings, Payment settings**: provider, the state's collection account number, bank and bank code (Paystack subaccount, or Remita).
4. **Settings, Ground rent rates**, if the titles have no rent amounts.
5. **Users**: add the state's admin and LGA officers. Hand over their temporary passwords securely.
6. **Upload titles** (or connect the state's GIS under **GIS sync**). Work through any titles marked "needs review".
7. **Settings, Bills**: preview, then generate. Leave "text each owner" off until you are ready.
8. Switch **Live for citizens** on. Make one small real payment end to end and **confirm the money reaches the state's account** before announcing anything.
9. Move Paystack to **live keys** (`PAYSTACK_SECRET` and the live webhook URL). Register the Termii sender ID and set `TERMII_*` when texting is approved. Run `smoke.mjs` again.
10. Take a database backup, and tighten Atlas Network Access.

Before sending real owners any SMS, confirm with the state the lawful basis for using their phone numbers (NDPA).

## When something is wrong
| You see | Likely cause |
|---|---|
| Render build fails with `tsc: not found` | the build command lost `--include=dev` (see `render.yaml`) |
| Browser console shows a CORS error | `CLIENT_URL` on Render does not match the website address (step 7) |
| The site shows errors for about a minute, then works | the free Render service was asleep |
| API logs show a MongoDB connection error | `MONGO_URI` wrong, or Atlas Network Access blocks Render (step 2) |
| `/r/...` or `/pay` shows "not found" after a refresh | Vercel Root Directory is not `web`, so `vercel.json` was not used |
| The website loads but every call fails or returns the site's own HTML | `API_URL` is not set on Vercel (the build writes it into `config.js`); set it and redeploy |
| Paying works but no receipt appears | webhook URL or `PAYSTACK_SECRET` wrong; open the status page, which re-checks on its own |
| Webhook calls answer 401 in Paystack's log | `PAYSTACK_SECRET` is from the other mode (test vs live) |
| No SMS | `TERMII_KEY` empty, sender ID not approved, or the owner has no phone number on file |
| Sign-in says "Too many failed attempts" | the account is locked for 15 minutes |
| `seed` says it refuses | it is protecting a remote database: read its message (`--wipe-remote`, `SEED_PASSWORD`) |

After the deployment is up, [docs/go-live.md](docs/go-live.md) walks through creating the admin logins, setting a state up and getting citizens paying.
