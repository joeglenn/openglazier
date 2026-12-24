#!/usr/bin/env bash
# Smoke check of a running OpenGlazier: smoke.sh <base-url> [domain]. Prints one line per check; exit 0 only if all pass.
#   smoke.sh http://127.0.0.1                 # on the droplet (or the published address on the dev box)
#   smoke.sh http://127.0.0.1 glass.example.com   # also HTTP→HTTPS over IPv4/IPv6 and HSTS on the domain
set -uo pipefail
[ $# -ge 1 ] && [ $# -le 2 ] || { echo "usage: smoke.sh <base-url> [domain]" >&2; exit 64; }
base=${1%/} domain=${2:-}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failed=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; failed=1; }
# get <url> [curl args…]: status code on stdout; headers in $tmp/h, body in $tmp/b.
get() { local u=$1; shift; curl -sS -m 20 -o "$tmp/b" -D "$tmp/h" -w '%{http_code}' "$@" "$u" 2>"$tmp/e"; }
header() { grep -i "^$1:" "$tmp/h" | tail -1 | cut -d: -f2- | sed 's/^ *//' | tr -d '\r'; }

if [ "$(get "$base/readyz")" = 200 ] && grep -q '"db":"ok"' "$tmp/b" && grep -q '"storage":"ok"' "$tmp/b" && grep -q '"pdf":"ok"' "$tmp/b"; then
  ok "/readyz: db, storage and pdf ok"
else bad "/readyz: $(cat "$tmp/b" "$tmp/e" 2>/dev/null | head -c 300)"; fi

for p in / /designs; do
  if [ "$(get "$base$p")" = 200 ] && grep -q '<title>OpenGlazier' "$tmp/b"; then ok "$p serves the app"; else bad "$p does not serve the app"; fi
done

if [ "$(get "$base/sw.js")" = 200 ] && header content-type | grep -qi javascript && header cache-control | grep -qi no-cache; then
  ok "/sw.js: javascript, cache-control no-cache"
else bad "/sw.js: $(header content-type); $(header cache-control)"; fi

# Only Caddy may ask the app about a TLS name: from outside, the path is just the SPA.
if [ "$(get "$base/internal/tls-allowed?domain=x")" = 200 ] && grep -q '<title>OpenGlazier' "$tmp/b"; then
  ok "/internal/tls-allowed is not proxied"
else bad "/internal/tls-allowed reaches the app"; fi

if [ -n "$domain" ]; then
  for v in 4 6; do
    code=$(get "http://$domain/" -I "-$v"); rc=$?
    if [ "$v" = 6 ] && { [ "$rc" = 6 ] || [ "$rc" = 7 ]; }; then
      echo "SKIP ipv6: this host has no IPv6 route"
    elif [ "$code" = 308 ] && [ "$(header location)" = "https://$domain/" ]; then
      ok "IPv$v: http://$domain/ → 308 https://$domain/"
    else bad "IPv$v: http://$domain/ gave $code $(header location)"; fi
  done
  if [ "$(get "https://$domain/" -I)" = 200 ] && header strict-transport-security | grep -q max-age; then
    ok "https://$domain/ sends strict-transport-security"
  else bad "https://$domain/: no HSTS or not 200 ($(cat "$tmp/e"))"; fi
fi
exit "$failed"
