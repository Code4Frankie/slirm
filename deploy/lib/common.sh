# shellcheck shell=bash
# Shared helpers for deploy.sh: output, saved settings, questions.

if [[ -t 1 ]]; then B=$'\e[1m'; G=$'\e[32m'; R=$'\e[31m'; Y=$'\e[33m'; D=$'\e[2m'; N=$'\e[0m'; else B=''; G=''; R=''; Y=''; D=''; N=''; fi
head_() { printf '\n%s== %s ==%s\n' "$B" "$*" "$N"; }
ok()   { printf '  %s✓%s %s\n' "$G" "$N" "$*"; }
warn() { printf '  %s!%s %s\n' "$Y" "$N" "$*"; }
info() { printf '  %s%s%s\n' "$D" "$*" "$N"; }
die()  { printf '  %s✗ %s%s\n' "$R" "$*" "$N" >&2; exit 1; }
say()  { printf '  %s\n' "$*"; }

# ---- saved settings: deploy/.deploy.env (owner-only, git-ignored). Values are written shell-quoted. ----
# shellcheck disable=SC1090
load_conf() { if [[ -f $CONF ]]; then set -a; . "$CONF"; set +a; fi; }
have()      { [[ -f $CONF ]] && grep -q "^$1=" "$CONF"; }
save_conf() {
  local k=$1 v=$2 tmp
  ( umask 077; touch "$CONF" ); chmod 600 "$CONF"
  tmp=$(mktemp); grep -v "^$k=" "$CONF" >"$tmp" || true
  printf '%s=%q\n' "$k" "$v" >>"$tmp"; cat "$tmp" >"$CONF"; rm -f "$tmp"
  printf -v "$k" '%s' "$v"; export "${k?}"
}
forget_conf() { local k; for k in "$@"; do [[ -f $CONF ]] && { local tmp; tmp=$(mktemp); grep -v "^$k=" "$CONF" >"$tmp" || true; cat "$tmp" >"$CONF"; rm -f "$tmp"; }; unset "$k"; done; }
mark_done() { touch "$STATE"; grep -qx "$1" "$STATE" || echo "$1" >>"$STATE"; }
is_done()   { [[ -f $STATE ]] && grep -qx "$1" "$STATE"; }

# ---- questions. A setting that is already saved is never asked again. ----
# ask VAR "question" [default]            required, shown as typed
# ask_secret VAR "question"               required, hidden while typing
# ask_optional VAR "question" [secret]    may be left empty (an empty answer is remembered)
ask() {
  local var=$1 prompt=$2 def=${3:-} ans
  have "$var" && return 0
  if [[ $NONINTERACTIVE == 1 ]]; then [[ -n $def ]] || die "Missing $var: put it in deploy/.deploy.env"; save_conf "$var" "$def"; return 0; fi
  read -r -p "  $prompt${def:+ [$def]}: " ans; ans=${ans:-$def}
  [[ -n $ans ]] || die "$var is required."
  save_conf "$var" "$ans"
}
ask_secret() {
  local var=$1 prompt=$2 ans
  have "$var" && [[ -n ${!var:-} ]] && return 0
  [[ $NONINTERACTIVE == 1 ]] && die "Missing $var: put it in deploy/.deploy.env"
  read -r -s -p "  $prompt (hidden): " ans; echo
  [[ -n $ans ]] || die "$var is required."
  save_conf "$var" "$ans"
}
ask_optional() {
  local var=$1 prompt=$2 secret=${3:-} ans=''
  have "$var" && return 0
  if [[ $NONINTERACTIVE == 1 ]]; then save_conf "$var" ''; return 0; fi
  if [[ $secret == secret ]]; then read -r -s -p "  $prompt (Enter to skip): " ans; echo; else read -r -p "  $prompt (Enter to skip): " ans; fi
  save_conf "$var" "$ans"
}
# prompt_once VAR "question" [secret]  asks every time and does NOT save the answer (passwords used once)
prompt_once() {
  local var=$1 prompt=$2 secret=${3:-} ans
  [[ -n ${!var:-} ]] && return 0
  [[ $NONINTERACTIVE == 1 ]] && die "Missing $var for a non-interactive run (set it in the environment)."
  if [[ $secret == secret ]]; then read -r -s -p "  $prompt (hidden): " ans; echo; else read -r -p "  $prompt: " ans; fi
  [[ -n $ans ]] || die "$var is required."
  printf -v "$var" '%s' "$ans"
}
confirm() {
  local q=$1 def=${2:-n} ans hint='y/N'
  [[ $def == y ]] && hint='Y/n'
  if [[ $NONINTERACTIVE == 1 ]]; then [[ $def == y ]]; return; fi
  read -r -p "  $q [$hint]: " ans; ans=${ans:-$def}
  [[ $ans =~ ^[Yy] ]]
}
mask() { local v=$1; if [[ ${#v} -le 8 ]]; then echo '********'; else echo "${v:0:4}…${v: -3}"; fi; }
