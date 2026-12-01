#!/usr/bin/env bash
# Stand-in for the Vercel CLI: records what it was asked to do.
LOG="${FAKE_VERCEL_LOG:-/tmp/fake-vercel.log}"
case "$1" in
  whoami) echo "tester" ;;
  project) echo "project $2 $3" >>"$LOG" ;;
  link) echo "link $*" >>"$LOG" ;;
  env) echo "env $2 $3 $4 value=$(cat)" >>"$LOG" ;;
  deploy) echo "deploy $*" >>"$LOG"; echo "Production: https://deployment-xyz.vercel.app [3s]" >&2; echo "Aliased: ${FAKE_SITE_URL:-http://127.0.0.1:5199} [3s]" >&2; echo "https://deployment-xyz.vercel.app" ;;
  login) echo "login" >>"$LOG" ;;
  *) exit 1 ;;
esac
