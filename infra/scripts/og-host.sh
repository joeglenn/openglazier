#!/usr/bin/env bash
# Runs the OpenGlazier container on its host (docs/ops/README.md):
#   og-host.sh start <tag> | upgrade <tag> | rollback | drill
# Installed on the droplet as /usr/local/sbin/openglazier-host by bootstrap-vps.sh. Exit 0 ok, 1 failed, 64 usage.
set -euo pipefail
OG_ETC=${OG_ETC:-/etc/openglazier}
OG_NAME=${OG_NAME:-openglazier}
OG_VOLUME=${OG_VOLUME:-openglazier}
OG_REPO=${OG_REPO:-ghcr.io/joeglenn/openglazier}
OG_PUBLISH=${OG_PUBLISH:-}  # empty: --network host (the droplet); set: -p $OG_PUBLISH, e.g. 127.0.0.1:8640:80
OG_DRILL_PORT=${OG_DRILL_PORT:-18649}
OG_MEMORY=${OG_MEMORY:-6g}
# Extra `docker run` arguments for the instance and for og-restore, e.g. a local restic repository's mount.
read -r -a extra <<<"${OG_DOCKER_ARGS:-}"
here=$(dirname "$(readlink -f "$0")")

usage() { echo "usage: $(basename "$0") start <tag> | upgrade <tag> | rollback | drill" >&2; exit 64; }
die() { echo "openglazier-host: $*" >&2; exit 1; }
say() { echo "openglazier-host: $*"; }
image() { echo "$OG_REPO:$1"; }
tag_file() { cat "$OG_ETC/$1-tag" 2>/dev/null || die "$OG_ETC/$1-tag is missing: no $1 tag recorded"; }
publish() { if [ -n "$OG_PUBLISH" ]; then echo -p "$OG_PUBLISH"; else echo --network host; fi; }
base_url() {
  [ -n "$OG_PUBLISH" ] || { echo http://127.0.0.1; return; }
  local addr=${OG_PUBLISH%:*}
  [[ $addr == *:* ]] || addr=127.0.0.1:$addr
  echo "http://$addr"
}

# Healthy within 5 minutes. A refused or crashed start (s6 stops the container, Docker restarts it) fails at once.
wait_healthy() {
  local s
  for _ in $(seq 100); do
    s=$(docker inspect -f '{{.State.Status}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$1") || return 1
    case $s in
      "running 0 healthy") return 0 ;;
      running\ 0\ *) sleep 3 ;;
      *) return 1 ;;
    esac
  done
  return 1
}

# start <tag>: run, wait until healthy, smoke-check, record the tag. On failure the container is stopped, kept for its logs.
start() {
  local tag=$1
  # shellcheck disable=SC2046 # publish() is two words on purpose
  docker run -d --name "$OG_NAME" --restart unless-stopped --stop-timeout 35 --memory "$OG_MEMORY" \
    -v "$OG_VOLUME:/data" --env-file "$OG_ETC/env" $(publish) "${extra[@]}" "$(image "$tag")" >/dev/null
  if wait_healthy "$OG_NAME" && bash "$here/smoke.sh" "$(base_url)"; then
    echo "$tag" >"$OG_ETC/current-tag"
    say "$OG_NAME runs $(image "$tag")"
    return 0
  fi
  docker stop -t 35 "$OG_NAME" >/dev/null 2>&1 || true
  docker logs --tail 40 "$OG_NAME" >&2 2>&1 || true
  echo "openglazier-host: $(image "$tag") did not become healthy; stopped it (docker logs $OG_NAME)" >&2
  return 1
}

remove_current() { docker rm -f "$OG_NAME" >/dev/null 2>&1 || true; }

upgrade() {
  local tag=$1 cur img
  img=$(image "$tag")
  docker pull -q "$img" >/dev/null || docker image inspect "$img" >/dev/null 2>&1 || die "cannot pull $img"
  cur=$(tag_file current)
  # The same tag only recreates the container (a changed env file): keep the tag a rollback goes back to.
  [ "$cur" = "$tag" ] || echo "$cur" >"$OG_ETC/previous-tag"
  docker stop -t 35 "$OG_NAME" >/dev/null 2>&1 || true
  remove_current
  # Never rolls back by itself: a refused or failed migration needs the owner's decision.
  start "$tag" || die "the upgrade to $tag failed. Its pre-migration dump is in the volume's backups/. To go back: $(basename "$0") rollback"
}

rollback() {
  local prev dump
  prev=$(tag_file previous)
  docker stop -t 35 "$OG_NAME" >/dev/null 2>&1 || true
  remove_current
  start "$prev" && return 0
  # After a contract migration og-migrate refuses and names the dump taken just before that upgrade.
  dump=$(docker logs "$OG_NAME" 2>&1 | sed -n 's/.*--entrypoint og-restore <this image> //p' | tail -1)
  [ -n "$dump" ] || die "$prev did not start and did not ask for a restore; see docker logs $OG_NAME"
  say "$prev refuses the newer schema; restoring $dump (changes made since that upgrade are lost)"
  remove_current
  docker run --rm -v "$OG_VOLUME:/data" "${extra[@]}" --entrypoint og-restore "$(image "$prev")" "$dump" \
    || die "og-restore $dump failed; the volume is unchanged if the restore did not complete"
  start "$prev" || die "$prev did not start after the restore"
}

# A restore drill into a throwaway volume, never touching the live one. Exit 0 only if every step passed.
drill() {
  local tag img id vol name ping
  tag=$(tag_file current)
  img=$(image "$tag")
  id=og-drill-$(date -u +%Y%m%dT%H%M%SZ)
  vol=$id name=$id
  # shellcheck disable=SC2064 # the names are fixed now
  trap "docker rm -f $name >/dev/null 2>&1; docker volume rm $vol >/dev/null 2>&1 || true" EXIT
  docker volume create "$vol" >/dev/null
  # The env file (restic credentials) goes to this one-off restore only.
  docker run --rm -v "$vol:/data" --env-file "$OG_ETC/env" "${extra[@]}" --entrypoint og-restore "$img" --from-restic latest \
    || die "drill: og-restore --from-restic latest failed"
  # ROLE=web and no env file: no workers, crons, email, SMS, payments or restic. It can never reach a customer.
  docker run -d --name "$name" -e ROLE=web --memory 2g -p "127.0.0.1:$OG_DRILL_PORT:80" -v "$vol:/data" "$img" >/dev/null
  wait_healthy "$name" || { docker logs --tail 40 "$name" >&2 2>&1; die "drill: the restored instance did not become healthy"; }
  bash "$here/smoke.sh" "http://127.0.0.1:$OG_DRILL_PORT" || die "drill: smoke check failed"
  docker exec "$name" openglazier verify-key || die "drill: verify-key failed"
  say "drill passed: $img restored from the newest snapshot"
  ping=${DRILL_PING_URL:-$(sed -n 's/^DRILL_PING_URL=//p' "$OG_ETC/env" | tail -1)}
  [ -z "$ping" ] || curl -fsS -m 15 -o /dev/null "$ping" || echo "openglazier-host: drill passed, but DRILL_PING_URL did not answer" >&2
}

[ $# -ge 1 ] || usage
case $1 in
  start | upgrade) [ $# -eq 2 ] || usage; "$1" "$2" ;;
  rollback | drill) [ $# -eq 1 ] || usage; "$1" ;;
  *) usage ;;
esac
