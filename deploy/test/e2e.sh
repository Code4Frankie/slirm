#!/usr/bin/env bash
# End-to-end test of deploy.sh with a mock Render API, a fake Vercel CLI and a LOCAL MongoDB. Needs MongoDB on $E2E_MONGO (default 127.0.0.1:27099).
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; SRC="$(cd "$HERE/../.." && pwd)"
MONGO_HOSTPORT="${E2E_MONGO:-127.0.0.1:27099}"; T="$(mktemp -d)"; PASS=0; FAIL=0; PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null; done; rm -rf "$T"; rm -rf "$SRC/api/dist"; }
trap cleanup EXIT
t() { if eval "$2"; then PASS=$((PASS+1)); echo "  ok   $1"; else FAIL=$((FAIL+1)); echo "  FAIL $1"; [[ -n ${3:-} ]] && sed "s/^/       | /" "$3" | tail -12; fi; }

echo "== build the real API (the website is plain files: nothing to build)"
(cd "$SRC/api" && npm run build >/dev/null 2>&1) || { echo "api build failed"; exit 2; }

echo "== a throwaway copy of the project, with a local 'GitHub'"
mkdir -p "$T/project" && (cd "$SRC" && tar --exclude=node_modules --exclude=.git --exclude='deploy/.deploy*' -cf - .) | tar -xf - -C "$T/project"
ln -s "$SRC/api/node_modules" "$T/project/api/node_modules"
git init -q --bare "$T/remote.git"
(cd "$T/project" && git init -q -b main && git remote add origin "$T/remote.git")
MONGO="mongodb://$MONGO_HOSTPORT/slirms_e2e"
conf() { cat >"$T/conf.env" <<CONF
RENDER_API_KEY=${1:-test-key}
RENDER_SERVICE_NAME=slirms-api
RENDER_PLAN=free
RENDER_REGION=frankfurt
VERCEL_PROJECT=slirms-web
GIT_BRANCH=main
GITHUB_REPO=test/slirms
PAYSTACK_SECRET=''
TERMII_KEY=''
TERMII_SENDER_ID=''
CLOUDINARY_URL=''
VERCEL_TOKEN=''
SITE_EXTRA_URLS=''
SEED_MODE=demo
MONGO_URI=${2:-$MONGO}
CONF
  chmod 600 "$T/conf.env"; rm -f "$T/state"; }
start_mock() { [[ -n ${MOCKPID:-} ]] && kill "$MOCKPID" 2>/dev/null; sleep 0.3
  (PORT=4900 MOCK_LOG="$T/render.log" "${@:-env}" node "$HERE/mock-render.mjs" >/dev/null 2>&1 & echo $! >"$T/mock.pid"); sleep 0.8; MOCKPID=$(cat "$T/mock.pid"); PIDS+=("$MOCKPID"); }
run() { DEPLOY_NONINTERACTIVE=1 DEPLOY_CONFIRM_ERASE=1 SEED_PASSWORD='River-stone-482' DEPLOY_POLL_SECONDS=1 \
  RENDER_API_URL=http://127.0.0.1:4900 VERCEL_CMD="$HERE/fake-vercel.sh" FAKE_VERCEL_LOG="$T/vercel.log" FAKE_SITE_URL=http://127.0.0.1:5199 \
  DEPLOY_ROOT="$T/project" DEPLOY_CONF="$T/conf.env" DEPLOY_STATE="$T/state" GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t bash "$SRC/deploy/deploy.sh" "$@"; }

echo "== start: mock Render, the real API on :4100, the website on :5199"
conf; start_mock
SECRETS=$(node -e 'console.log(require("crypto").randomBytes(32).toString("base64"))')
(cd "$SRC/api" && PORT=4100 NODE_ENV=production MONGO_URI="$MONGO" JWT_SECRET=e2e-secret-1234567890abcdef SECRETS_KEY="$SECRETS" CLIENT_URL=http://127.0.0.1:5199 node dist/index.js >"$T/api.log" 2>&1 & echo $! >"$T/api.pid"); PIDS+=("$(cat "$T/api.pid")")
(cd "$SRC/web" && PORT=5199 API_URL=http://127.0.0.1:4100 node dev-server.mjs >"$T/web.log" 2>&1 & echo $! >"$T/cl.pid"); PIDS+=("$(cat "$T/cl.pid")")
for i in $(seq 1 25); do curl -sf localhost:4100/health >/dev/null && curl -sf localhost:5199/ >/dev/null && break; sleep 1; done

echo "== 1. the whole flow, first run"
run all >"$T/run1.out" 2>&1; RC=$?
t "completes with exit code 0" "[[ $RC == 0 ]]"
t "the smoke test at the end passed" "grep -q 'all checks passed' '$T/run1.out'"
t "code was pushed to the (local) GitHub" "git --git-dir='$T/remote.git' log -1 --format=%s main >/dev/null 2>&1"
t "the secrets file is private (mode 600)" "[[ \$(stat -c %a '$T/conf.env') == 600 ]]"
t "secrets were generated" "grep -q '^JWT_SECRET=' '$T/conf.env' && grep -q '^SECRETS_KEY=' '$T/conf.env'"
LEAKPAT="test-key|River-stone-482|$(grep '^JWT_SECRET=' "$T/conf.env" | cut -d= -f2 | head -c 20)|$(grep '^SECRETS_KEY=' "$T/conf.env" | cut -d= -f2 | head -c 12)"
grep -nE "$LEAKPAT" "$T/run1.out" >"$T/leak.txt" 2>&1; t "no secret was echoed to the screen" "[[ ! -s '$T/leak.txt' ]]" "$T/leak.txt"
node -e '
const fs=require("fs"); const L=fs.readFileSync(process.argv[1],"utf8").trim().split("\n").map(JSON.parse);
const post=L.filter(r=>r.method==="POST"&&r.path==="/services"); const b=post[0]&&post[0].body||{};
const env=Object.fromEntries((b.envVars||[]).map(v=>[v.key,v.value]));
const put=Object.fromEntries(L.filter(r=>r.method==="PUT").map(r=>[r.path.split("/").pop(),r.body.value]));
const checks={
 "created exactly one web service": post.length===1 && b.type==="web_service",
 "service uses the right repo, root, owner": b.repo==="https://github.com/test/slirms" && b.rootDir==="api" && b.ownerId==="tea-test",
 "build command keeps dev dependencies": /--include=dev/.test(b.serviceDetails.envSpecificDetails.buildCommand),
 "health check path is /health": b.serviceDetails.healthCheckPath==="/health",
 "Node 22 and production mode were set": env.NODE_VERSION==="22" && env.NODE_ENV==="production",
 "database and secrets were sent": !!env.MONGO_URI && env.JWT_SECRET.length>30 && !!env.SECRETS_KEY,
 "empty optional settings were NOT sent": !("PAYSTACK_SECRET" in env) && !("TERMII_KEY" in env),
 "CORS origin updated to the real website": put.CLIENT_URL==="http://127.0.0.1:5199",
 "receipt verify link updated": put.VERIFY_BASE_URL==="http://127.0.0.1:5199/r",
 "a redeploy was triggered after wiring": L.some(r=>r.method==="POST"&&/\/deploys$/.test(r.path)),
 "every request used the API key": L.every(r=>r.auth==="Bearer test-key"),
};
let bad=0; for(const [k,v] of Object.entries(checks)){ console.log((v?"  ok   ":"  FAIL ")+k); if(!v) bad++; } process.exit(bad?1:0);' "$T/render.log"; [[ $? == 0 ]] && PASS=$((PASS+11)) || FAIL=$((FAIL+1))
t "Vercel got API_URL pointing at the API" "grep -q 'env add API_URL production value=http://127.0.0.1:4100' '$T/vercel.log'"
t "Vercel project was linked and deployed to production" "grep -q 'link --yes --project slirms-web' '$T/vercel.log' && grep -q 'deploy --prod --yes' '$T/vercel.log'"
t "demo data reached the database" "NODE_PATH='$SRC/api/node_modules' node -e 'const m=require(\"mongoose\");m.connect(\"$MONGO\").then(async()=>{const n=await m.connection.db.collection(\"titles\").countDocuments();await m.disconnect();process.exit(n>1000?0:1)})'"

echo "== 2. running it again changes nothing it should not"
run all >"$T/run2.out" 2>&1; RC=$?
t "second run completes" "[[ $RC == 0 ]]"
t "no second service was created" "[[ \$(grep -c '\"method\":\"POST\",\"path\":\"/services\"' '$T/render.log') == 1 ]]"
t "the data was kept, not erased" "grep -q 'Keeping the existing data' '$T/run2.out'"

echo "== 3. failures explain themselves"
conf bad-key; start_mock
run api >"$T/f1.out" 2>&1; t "a wrong Render key is explained" "grep -q 'Render rejected the API key' '$T/f1.out' && grep -q 'Unauthorized' '$T/f1.out'"
conf test-key; start_mock env MOCK_CREATE=reject
run api >"$T/f2.out" 2>&1; t "a refused service creation shows Render's reason and a hint" "grep -q 'plan free is not available' '$T/f2.out' && grep -q 'starter' '$T/f2.out'" "$T/f2.out"
conf test-key; start_mock env MOCK_DEPLOY=fail
run api >"$T/f3.out" 2>&1; t "a failed build points to the logs" "grep -q \"ended as 'build_failed'\" '$T/f3.out' && grep -q 'dashboard.render.com' '$T/f3.out'"
conf test-key "mongodb://127.0.0.1:1/slirms"; start_mock
run database >"$T/f4.out" 2>&1; t "an unreachable database is explained and the bad string forgotten" "grep -q 'Could not reach the database' '$T/f4.out' && ! grep -q '^MONGO_URI=' '$T/conf.env'"
conf test-key "postgres://nope"; start_mock
run database >"$T/f5.out" 2>&1; t "a wrong kind of connection string is explained" "grep -q 'MongoDB connection string' '$T/f5.out'"
conf; start_mock; run data >"$T/f6.out" 2>&1; mkdir -p "$T/x"; 
DEPLOY_CONFIRM_ERASE=0 DEPLOY_NONINTERACTIVE=1 DEPLOY_ROOT="$T/project" DEPLOY_CONF="$T/conf.env" DEPLOY_STATE="$T/state2" bash "$SRC/deploy/deploy.sh" data >"$T/f7.out" 2>&1; t "erasing refuses without explicit confirmation" "grep -q 'DEPLOY_CONFIRM_ERASE' '$T/f7.out'" "$T/f7.out"
t "'forget' clears a saved setting" "run forget PAYSTACK_SECRET >/dev/null 2>&1; ! grep -q '^PAYSTACK_SECRET=' '$T/conf.env'"
echo; echo "passed: $PASS   failed: $FAIL"; [[ $FAIL == 0 ]]
