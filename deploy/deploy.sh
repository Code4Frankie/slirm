#!/usr/bin/env bash
# SLIRMS guided deployment: GitHub -> MongoDB Atlas -> Render (API) -> data -> Vercel (website) -> wiring -> smoke test.
# Run from the project root in the VS Code terminal:   bash deploy/deploy.sh all      (or use Terminal > Run Task)
# Every step is safe to run again: saved answers are not asked twice, existing services are updated, not duplicated.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${DEPLOY_ROOT:-$(cd "$HERE/.." && pwd)}"
CONF="${DEPLOY_CONF:-$HERE/.deploy.env}"
STATE="${DEPLOY_STATE:-$HERE/.deploy.state}"
RENDER_API_URL="${RENDER_API_URL:-https://api.render.com/v1}"
NONINTERACTIVE="${DEPLOY_NONINTERACTIVE:-0}"
# shellcheck source=lib/common.sh
. "$HERE/lib/common.sh"
load_conf

RESP="$(mktemp)"; trap 'rm -f "$RESP"' EXIT
jget() { node "$HERE/lib/json.mjs" get "$1"; }

# ---------------------------------------------------------------- Render API
render() {  # render METHOD PATH [-]   (JSON body on stdin when the third argument is "-"); response body in $RESP
  local method=$1 path=$2 body=${3:-} hdr code
  hdr=$(mktemp)  # the key goes in a private temp file so it never shows in the process list
  printf 'Authorization: Bearer %s\nAccept: application/json\nContent-Type: application/json\n' "$RENDER_API_KEY" >"$hdr"
  local args=(-sS -X "$method" -H "@$hdr" -o "$RESP" -w '%{http_code}' --connect-timeout 15 --max-time 90)
  [[ $body == "-" ]] && args+=(--data-binary @-)
  code=$(curl "${args[@]}" "$RENDER_API_URL$path") || { rm -f "$hdr"; die "Could not reach Render at $RENDER_API_URL"; }
  rm -f "$hdr"
  if [[ $code != 2* ]]; then
    RENDER_ERR="HTTP $code: $(node "$HERE/lib/json.mjs" message <"$RESP" 2>/dev/null || cat "$RESP")"
    return 1
  fi
}
render_set_env() {  # render_set_env SERVICE_ID  : pushes the current settings to the service
  local sid=$1 key val n=0
  while IFS=$'\t' read -r key val; do
    render PUT "/services/$sid/env-vars/$key" - < <(printf '%s' "$val" | node "$HERE/lib/json.mjs" wrap) || die "Could not set $key on Render ($RENDER_ERR)"
    n=$((n+1))
  done < <(node "$HERE/lib/payloads.mjs" env | node -e 'for (const v of JSON.parse(require("fs").readFileSync(0,"utf8"))) console.log(v.key+"\t"+v.value)')
  ok "$n settings sent to Render"
}
render_deploy() {  # starts a deploy and waits until it is live
  local sid=$1
  render POST "/services/$sid/deploys" - <<<'{"clearCache":"do_not_clear"}' || die "Could not start a deploy ($RENDER_ERR)"
  wait_deploy "$sid" "$(jget id <"$RESP")"
}
wait_deploy() {
  local sid=$1 did=$2 start=$SECONDS last='' st
  info "Building and starting on Render (the first time takes a few minutes)"
  while (( SECONDS - start < 1500 )); do
    render GET "/services/$sid/deploys/$did" || die "Could not read the deploy ($RENDER_ERR)"
    st=$(jget status <"$RESP" || echo unknown)
    [[ $st != "$last" ]] && { info "deploy: $st"; last=$st; }
    case $st in
      live) ok "Deploy is live"; return 0 ;;
      build_failed|update_failed|pre_deploy_failed|canceled) die "The deploy ended as '$st'. Open the logs: https://dashboard.render.com/web/$sid/logs" ;;
    esac
    sleep "${DEPLOY_POLL_SECONDS:-6}"
  done
  die "The deploy did not finish within 25 minutes. Check https://dashboard.render.com/web/$sid"
}
wait_health() {  # a free Render service wakes slowly, so be patient
  local url=$1 start=$SECONDS
  info "Waiting for $url"
  while (( SECONDS - start < 420 )); do
    if curl -sf --max-time 20 "$url" 2>/dev/null | grep -q '"ok"'; then ok "$url answers"; return 0; fi
    sleep 5
  done
  die "$url did not answer. Check the Render logs: usually MONGO_URI is wrong or Atlas blocks Render (Network Access)."
}
service_url() {  # the public address of a Render service
  render GET "/services/$1" || die "Could not read the service ($RENDER_ERR)"
  jget serviceDetails.url <"$RESP" || jget service.serviceDetails.url <"$RESP" || die "Render did not report the service address."
}

# ---------------------------------------------------------------- steps
ensure_secrets() {  # generated once, whichever step runs first
  have JWT_SECRET || save_conf JWT_SECRET "$(node -e 'console.log(require("crypto").randomBytes(48).toString("base64url"))')"
  have SECRETS_KEY || save_conf SECRETS_KEY "$(node -e 'console.log(require("crypto").randomBytes(32).toString("base64"))')"
}
step_check() {
  head_ "Checking this computer"
  local bad=0 v a b
  if command -v node >/dev/null; then
    v=$(node -v | sed 's/^v//'); IFS=. read -r a b _ <<<"$v"
    if (( a > 22 || (a == 22 && b >= 19) )); then ok "Node $v"; else warn "Node $v is too old: the project needs 22.19 or newer (https://nodejs.org)"; bad=1; fi
  else warn "Node.js is not installed (https://nodejs.org)"; bad=1; fi
  local t; for t in git curl npm; do if command -v "$t" >/dev/null; then ok "$t"; else warn "$t is not installed"; bad=1; fi; done
  if command -v gh >/dev/null; then ok "GitHub CLI (gh) found"; else info "GitHub CLI (gh) not found: optional, I will ask for a repository address instead"; fi
  [[ -d $ROOT/api && -d $ROOT/web ]] || { warn "Run this from the SLIRMS project folder (it needs api/ and web/)"; bad=1; }
  (( bad == 0 )) || die "Fix the items above and run this again."
}

step_config() {
  head_ "Your settings"
  say "Answers are saved in deploy/.deploy.env (private to you, and excluded from git)."
  say "Render API key: create one at https://dashboard.render.com/u/settings#api-keys"
  ask_secret RENDER_API_KEY "Render API key"
  ask RENDER_SERVICE_NAME "Name for the API service on Render" slirms-api
  ask RENDER_PLAN "Render plan (free sleeps when idle; use starter for real use)" free
  ask RENDER_REGION "Render region (oregon, ohio, virginia, frankfurt, singapore)" frankfurt
  ask VERCEL_PROJECT "Name for the website project on Vercel" slirms-web
  ask GIT_BRANCH "Git branch to deploy" main
  ensure_secrets
  ok "Secrets generated (JWT_SECRET, SECRETS_KEY). Back up deploy/.deploy.env: losing SECRETS_KEY makes stored GIS passwords unreadable."
  say "Optional now, add later by running 'forget' for that setting and this step again:"
  ask_optional PAYSTACK_SECRET "Paystack TEST secret key (sk_test_...)" secret
  if [[ -n ${PAYSTACK_SECRET:-} && ! $PAYSTACK_SECRET =~ ^sk_(test|live)_ ]]; then warn "That does not look like a Paystack secret key (it starts with sk_test_ or sk_live_)."; fi
  ask_optional TERMII_KEY "Termii API key (for SMS)" secret
  ask_optional TERMII_SENDER_ID "Termii sender ID"
  ask_optional CLOUDINARY_URL "Cloudinary URL (receipt archive; cloudinary://key:secret@cloud)" secret
}

step_github() {
  head_ "GitHub"
  cd "$ROOT"
  [[ -d .git ]] || { git init -q -b "$GIT_BRANCH" 2>/dev/null || { git init -q && git checkout -q -b "$GIT_BRANCH"; }; ok "Started a git repository"; }
  # never let the saved secrets be committed
  git check-ignore -q "deploy/.deploy.env" 2>/dev/null || [[ ! -f deploy/.deploy.env ]] || die "deploy/.deploy.env is not ignored by git. Add it to .gitignore first."
  if [[ -n $(git status --porcelain) ]]; then
    local msg="Deploy SLIRMS"
    if [[ $NONINTERACTIVE != 1 ]]; then read -r -p "  Commit message [$msg]: " m; msg=${m:-$msg}; fi
    git add -A && git -c user.name="${GIT_AUTHOR_NAME:-$(git config user.name || echo SLIRMS)}" -c user.email="${GIT_AUTHOR_EMAIL:-$(git config user.email || echo deploy@localhost)}" commit -q -m "$msg"
    ok "Committed your changes"
  fi
  if ! git remote get-url origin >/dev/null 2>&1; then
    if command -v gh >/dev/null && gh auth status >/dev/null 2>&1 && confirm "Create a private GitHub repository for this project now?" y; then
      ask GITHUB_REPO_NAME "Repository name" slirms
      gh repo create "$GITHUB_REPO_NAME" --private --source . --remote origin --push || die "Could not create the repository"
    else
      say "Create an EMPTY PRIVATE repository on https://github.com/new, then paste its address."
      [[ $NONINTERACTIVE == 1 ]] && die "No git remote 'origin' is set."
      read -r -p "  Repository address (https://github.com/you/slirms.git): " url
      [[ -n $url ]] || die "A repository address is required."
      git remote add origin "$url"
    fi
  fi
  git push -u origin "$GIT_BRANCH" 2>&1 | sed 's/^/    /' || die "Could not push. Check you are signed in to GitHub (git credential helper, or 'gh auth login')."
  if ! have GITHUB_REPO; then
    local url repo; url=$(git remote get-url origin)
    repo=$(printf '%s' "$url" | sed -E 's#^(git@github\.com:|https://([^@/]+@)?github\.com/)##; s#\.git$##')
    [[ $repo =~ ^[^/]+/[^/]+$ ]] || die "Render needs a GitHub repository, but the remote is '$url'."
    save_conf GITHUB_REPO "$repo"
  fi
  ok "Code is on GitHub: $GITHUB_REPO"
  info "Render must be allowed to read it: https://dashboard.render.com/ > Account Settings > GitHub > connect, and include this repository."
}

api_deps() { [[ -x $ROOT/api/node_modules/.bin/tsx ]] || { info "Installing server dependencies (one time)"; (cd "$ROOT/api" && npm install --no-audit --no-fund --loglevel=error); }; }

step_database() {
  head_ "Database (MongoDB Atlas)"
  api_deps
  if ! have MONGO_URI; then
    say "Atlas is the one step done in the browser (3 minutes):"
    say " 1. https://cloud.mongodb.com > create a free M0 cluster (pick a region near your users, for example AWS Frankfurt)."
    say " 2. Database Access > add a user with a strong password."
    say " 3. Network Access > add 0.0.0.0/0 for now (tighten it later, see DEPLOY.md)."
    say " 4. Connect > Drivers > copy the connection string."
    ask_secret MONGO_URI "Paste the connection string"
  fi
  local norm
  norm=$(MONGO_URI="$MONGO_URI" NODE_PATH="$ROOT/api/node_modules" node "$HERE/lib/mongo-check.cjs" normalize) || die "That is not a valid MongoDB connection string."
  [[ $norm == "$MONGO_URI" ]] || { save_conf MONGO_URI "$norm"; info "Added the database name to the connection string"; }
  local out
  out=$(MONGO_URI="$MONGO_URI" NODE_PATH="$ROOT/api/node_modules" node "$HERE/lib/mongo-check.cjs" check 2>&1) || { forget_conf MONGO_URI; die "$out (The saved string was cleared: run this step again.)"; }
  ok "Connected to $out"
}

step_api() {
  head_ "API on Render"
  ensure_secrets
  have GITHUB_REPO || die "Run the GitHub step first."
  have MONGO_URI || die "Run the database step first."
  render GET /owners || die "Render rejected the API key ($RENDER_ERR). Create a new one at https://dashboard.render.com/u/settings#api-keys"
  ok "Render API key works"
  if ! have RENDER_OWNER_ID; then
    local count; count=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).length)' <"$RESP")
    if [[ $count == 1 || $NONINTERACTIVE == 1 ]]; then save_conf RENDER_OWNER_ID "$(jget 0.owner.id <"$RESP")"
    else
      node -e 'JSON.parse(require("fs").readFileSync(0,"utf8")).forEach((o,i)=>console.log("    "+(i+1)+") "+o.owner.name+" ("+o.owner.type+")"))' <"$RESP"
      local n; read -r -p "  Which workspace? [1]: " n; n=${n:-1}
      save_conf RENDER_OWNER_ID "$(jget "$((n-1)).owner.id" <"$RESP")"
    fi
  fi
  local sid=${RENDER_SERVICE_ID:-}
  if [[ -z $sid ]]; then render GET "/services?name=$RENDER_SERVICE_NAME&limit=20" && sid=$(node "$HERE/lib/json.mjs" find "$RENDER_SERVICE_NAME" <"$RESP" || true); fi
  if [[ -z $sid ]]; then
    info "Creating the service '$RENDER_SERVICE_NAME'"
    # the website address is not known yet: a placeholder is used until the 'connect' step replaces it
    render POST /services - < <(CLIENT_URL="${CLIENT_URL:-https://placeholder.example}" VERIFY_BASE_URL="${VERIFY_BASE_URL:-https://placeholder.example/r}" node "$HERE/lib/payloads.mjs" web) \
      || die "Render would not create the service ($RENDER_ERR). If the plan '$RENDER_PLAN' is the problem, try 'starter'; if it cannot see the repository, connect GitHub in Render first."
    sid=$(jget service.id <"$RESP") || die "Render did not return a service id."
    local did; did=$(jget deployId <"$RESP" || true)   # read before any other call overwrites the response
    save_conf RENDER_SERVICE_ID "$sid"
    ok "Service created ($sid)"
    if [[ -z $did ]]; then render GET "/services/$sid/deploys?limit=1" && did=$(jget 0.deploy.id <"$RESP" || jget 0.id <"$RESP" || true); fi
    [[ -n $did ]] || die "Render did not report the first deploy. Open https://dashboard.render.com/web/$sid"
    wait_deploy "$sid" "$did"
  else
    save_conf RENDER_SERVICE_ID "$sid"
    ok "Found the existing service ($sid): updating its settings"
    render_set_env "$sid"
    render_deploy "$sid"
  fi
  save_conf API_URL "$(service_url "$sid")"
  ok "API address: $API_URL"
  wait_health "$API_URL/health"
  if confirm "Also create the three scheduled jobs (yearly bills, daily reminders, nightly GIS sync)? Render bills these separately." n; then
    local k name
    for k in bills reminders gis; do
      name=$(node -e 'console.log(JSON.parse(process.argv[1]).name)' "$(node "$HERE/lib/payloads.mjs" cron "$k")")
      if render GET "/services?name=$name&limit=20" && node "$HERE/lib/json.mjs" find "$name" <"$RESP" >/dev/null; then ok "$name already exists"; continue; fi
      if render POST /services - < <(node "$HERE/lib/payloads.mjs" cron "$k"); then ok "Created $name"; else warn "Could not create $name ($RENDER_ERR)"; fi
    done
  fi
}

step_data() {
  head_ "Data"
  ensure_secrets
  api_deps
  have MONGO_URI || die "Run the database step first."
  if is_done data && ! confirm "Data was already loaded. Load it again? THIS ERASES THE DATABASE." n; then ok "Keeping the existing data"; return 0; fi
  ask SEED_MODE "Load DEMO data (fake titles for six states) or REAL (states and LGAs only, then you create the first admin)? (demo/real)" demo
  local run=(npm run --silent) ; local seed_env=(MONGO_URI="$MONGO_URI" JWT_SECRET="$JWT_SECRET")
  warn "This ERASES every collection in the database at the address you gave."
  if [[ $NONINTERACTIVE == 1 ]]; then [[ ${DEPLOY_CONFIRM_ERASE:-0} == 1 ]] || die "Set DEPLOY_CONFIRM_ERASE=1 to allow this in a non-interactive run."
  else local w; read -r -p "  Type ERASE to continue: " w; [[ $w == ERASE ]] || die "Cancelled. Nothing was changed."; fi
  if [[ $SEED_MODE == demo ]]; then
    say "Choose a password for the demo accounts (10+ characters, letters and numbers). It is used once and not saved."
    prompt_once SEED_PASSWORD "Demo account password" secret
    [[ ${#SEED_PASSWORD} -ge 10 && $SEED_PASSWORD =~ [A-Za-z] && $SEED_PASSWORD =~ [0-9] && $SEED_PASSWORD != 'ChangeMe123!' ]] || die "That password is too weak or is the public default."
    (cd "$ROOT/api" && env "${seed_env[@]}" SEED_PASSWORD="$SEED_PASSWORD" "${run[@]}" seed -- --wipe-remote) || die "Seeding failed."
    ok "Demo data loaded. Accounts: super@slirms.test, admin.bn@slirms.test, officer.bn@slirms.test (the password you chose)"
  else
    (cd "$ROOT/api" && env "${seed_env[@]}" "${run[@]}" seed -- --wipe-remote --reference-only) || die "Seeding failed."
    ask ADMIN_EMAIL "Email for the first platform administrator"
    ask ADMIN_NAME "Their name" "Platform Admin"
    (cd "$ROOT/api" && env "${seed_env[@]}" "${run[@]}" create-admin -- "$ADMIN_EMAIL" "$ADMIN_NAME") || die "Could not create the administrator."
    warn "Write the temporary password above down now: it is shown once."
  fi
  mark_done data
}

vercel_cmd() { # shellcheck disable=SC2086
  ${VERCEL_CMD:-npx --yes vercel@latest} "$@"; }

step_website() {
  head_ "Website on Vercel"
  have API_URL || die "Run the API step first."
  ask_optional VERCEL_TOKEN "Vercel token (https://vercel.com/account/tokens), or Enter to sign in through the browser" secret
  [[ -n ${VERCEL_TOKEN:-} ]] && export VERCEL_TOKEN
  if ! vercel_cmd whoami >/dev/null 2>&1; then
    [[ $NONINTERACTIVE == 1 ]] && die "Not signed in to Vercel."
    say "Signing in to Vercel (a browser window opens)."; vercel_cmd login || die "Vercel sign-in failed."
  fi
  ok "Signed in to Vercel as $(vercel_cmd whoami 2>/dev/null | tail -1)"
  cd "$ROOT/web"
  vercel_cmd project add "$VERCEL_PROJECT" >/dev/null 2>&1 || vercel_cmd project create "$VERCEL_PROJECT" >/dev/null 2>&1 || true
  vercel_cmd link --yes --project "$VERCEL_PROJECT" >/dev/null || die "Could not link the project '$VERCEL_PROJECT' on Vercel."
  printf '%s' "$API_URL" | vercel_cmd env add API_URL production --force >/dev/null || die "Could not set API_URL on Vercel."
  ok "API_URL set to $API_URL"
  info "Building and deploying the website"
  local out err; out=$(mktemp); err=$(mktemp)
  if ! vercel_cmd deploy --prod --yes >"$out" 2>"$err"; then sed 's/^/    /' "$err" >&2; rm -f "$out" "$err"; die "The Vercel deploy failed."; fi
  local alias; alias=$(grep -Eo 'Aliased: https?://[^ ]+' "$err" | tail -1 | sed 's/^Aliased: //' || true)
  [[ -n $alias ]] || alias=$(grep -Eo 'https?://[^ ]+' "$out" | tail -1 || true)
  rm -f "$out" "$err"
  if ! have SITE_URL; then
    if [[ $NONINTERACTIVE == 1 ]]; then [[ -n $alias ]] || die "Could not detect the website address."; save_conf SITE_URL "$alias"
    else read -r -p "  Website address [${alias:-https://...}]: " s; s=${s:-$alias}; [[ -n $s ]] || die "A website address is required."; save_conf SITE_URL "${s%/}"; fi
  fi
  ask_optional SITE_EXTRA_URLS "Other addresses people will use, comma-separated (for example your own domain)"
  ok "Website: $SITE_URL"
}

step_connect() {
  head_ "Connecting the API and the website"
  have SITE_URL || die "Run the website step first."
  have RENDER_SERVICE_ID || die "Run the API step first."
  save_conf CLIENT_URL "$SITE_URL${SITE_EXTRA_URLS:+,$SITE_EXTRA_URLS}"
  save_conf VERIFY_BASE_URL "$SITE_URL/r"
  render_set_env "$RENDER_SERVICE_ID"
  render_deploy "$RENDER_SERVICE_ID"
  wait_health "$API_URL/health"
  say "One thing only you can do (Paystack has no way to set it from here):"
  say "  Paystack dashboard > Test mode > Settings > API Keys & Webhooks > Test Webhook URL:"
  say "  ${B}$API_URL/api/v1/webhooks/paystack${N}"
}

step_smoke() {
  head_ "Checking the deployment"
  have API_URL || die "Nothing deployed yet."
  local email='' pw=''
  if [[ $NONINTERACTIVE != 1 ]] && confirm "Also test a staff sign-in?" n; then read -r -p "  Staff email: " email; read -r -s -p "  Password (hidden): " pw; echo; fi
  SMOKE_EMAIL="$email" SMOKE_PASSWORD="$pw" node "$ROOT/api/scripts/smoke.mjs" "$API_URL" "${SITE_URL:-}"
}

step_status() {
  head_ "Status"
  say "API key:        $( [[ -n ${RENDER_API_KEY:-} ]] && mask "$RENDER_API_KEY" || echo 'not set')"
  say "Repository:     ${GITHUB_REPO:-not set}"
  say "Database:       $( [[ -n ${MONGO_URI:-} ]] && echo 'set' || echo 'not set')"
  say "API:            ${API_URL:-not deployed}"
  say "Website:        ${SITE_URL:-not deployed}"
  say "Paystack key:   $( [[ -n ${PAYSTACK_SECRET:-} ]] && echo set || echo 'not set')   Termii: $( [[ -n ${TERMII_KEY:-} ]] && echo set || echo 'not set')   Cloudinary: $( [[ -n ${CLOUDINARY_URL:-} ]] && echo set || echo 'not set')"
  if have RENDER_SERVICE_ID && have RENDER_API_KEY; then
    if render GET "/services/$RENDER_SERVICE_ID/deploys?limit=1"; then say "Latest deploy:  $(jget 0.deploy.status <"$RESP" || jget 0.status <"$RESP" || echo unknown)"; fi
  fi
}

step_redeploy() {
  head_ "Redeploying after changes"
  have RENDER_SERVICE_ID || die "Nothing deployed yet: run 'all' first."
  step_github
  step_database
  render_set_env "$RENDER_SERVICE_ID"
  render_deploy "$RENDER_SERVICE_ID"
  wait_health "$API_URL/health"
  step_website
  step_smoke
}

usage() {
  cat <<USAGE
SLIRMS deployment.   bash deploy/deploy.sh <step>

  all        every step below, in order, asking questions as it goes (safe to run again)
  check      is this computer ready? (Node, git, curl)
  config     your settings and secrets (saved privately; asked once)
  github     commit and push the code to GitHub
  database   MongoDB Atlas connection (tested)
  api        create or update the API on Render and wait until it is healthy
  data       load demo data, or reference data plus the first admin (ERASES the database)
  website    deploy the website to Vercel
  connect    point the API at the website (CORS, payment return, receipt links)
  smoke      check the live deployment
  status     what is configured and the latest deploy
  redeploy   push changes and redeploy API and website
  forget KEY...   clear saved setting(s) so they are asked again (for example PAYSTACK_SECRET)
USAGE
}

cmd=${1:-}; [[ $# -gt 0 ]] && shift
case $cmd in
  all) step_check; step_config; step_github; step_database; step_api; step_data; step_website; step_connect; step_smoke
       head_ "Done"; say "Next: set the Paystack webhook (shown above), then follow the walkthrough in DEPLOY.md, section 10." ;;
  check) step_check ;;   config) step_check; step_config ;;   github) step_github ;;   database) step_database ;;
  api) step_check; step_config; step_api ;;   data) step_data ;;   website) step_website ;;   connect) step_connect ;;
  smoke) step_smoke ;;   status) step_status ;;   redeploy) step_redeploy ;;
  forget) [[ $# -gt 0 ]] || die "Which setting? For example: forget PAYSTACK_SECRET"; forget_conf "$@"; ok "Cleared: $*" ;;
  *) usage; [[ -z $cmd || $cmd == help || $cmd == -h ]] || exit 1 ;;
esac
