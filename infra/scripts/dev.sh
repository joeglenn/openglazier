#!/usr/bin/env bash
# One-command dev stack: dev Postgres (compose), migrations, the api (tsx watch) and Vite with
# the /api proxy. `dev.sh down` stops it and deletes the dev database and files.
set -euo pipefail
cd "$(dirname "$0")/../.."
env_file=infra/compose/.env
data=.dev-data
project="og-dev-$(basename "$PWD")" # one per checkout, so worktrees do not share a database
compose() { docker compose -p "$project" -f infra/compose/docker-compose.yml --env-file "$env_file" "$@"; }

if [ "${1:-}" = down ]; then
  compose down -v --remove-orphans
  rm -rf "$data"
  exit 0
fi

if [ ! -f "$env_file" ]; then
  sed -e "s/^POSTGRES_PASSWORD=$/POSTGRES_PASSWORD=$(openssl rand -hex 32)/" \
    -e "s/^APP_ENCRYPTION_KEY=$/APP_ENCRYPTION_KEY=$(openssl rand -hex 32)/" \
    infra/compose/.env.example >"$env_file"
  echo "Wrote $env_file with fresh secrets."
fi
set -a
# shellcheck source=/dev/null
. "./$env_file"
set +a
export DATABASE_URL="postgresql://$POSTGRES_USER:$POSTGRES_PASSWORD@127.0.0.1:${POSTGRES_PORT:-5432}/$POSTGRES_DB"
export STORAGE_FS_ROOT="$PWD/$data/storage"
mkdir -p "$STORAGE_FS_ROOT"

compose up -d --wait postgres
trap 'trap - EXIT; kill 0' EXIT # stops the api and vite with the script
pnpm --filter @openglazier/api dev &
api=$!

until curl -fs http://127.0.0.1:3000/healthz >/dev/null; do
  kill -0 "$api" 2>/dev/null || { echo "The api did not start." >&2; exit 1; }
  sleep 1
done
if token=$(pnpm --silent --filter @openglazier/api exec tsx --conditions=@openglazier/source src/cli.ts setup-token); then
  printf '\n  Setup token: %s\n  (valid 24 h; every api restart issues a new one and logs it)\n\n' "$token"
fi
pnpm --filter @openglazier/web dev --host 0.0.0.0 --port "${WEB_PORT:-8640}" --strictPort
