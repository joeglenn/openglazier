#!/usr/bin/env bash
# Real-API e2e: builds, boots infra/compose/e2e-real.yml under a unique project name, takes the setup
# token from the CLI, runs apps/web/e2e-real in Playwright (then phase9-no-smtp.spec.ts on the same
# instance rebooted without SMTP_URL) and removes every container, network and volume it made.
# With OG_IMAGE=<tag> the same specs run against that image (infra/compose/e2e-image.yml).
# Screenshots go to $OG_SHOTS (default: apps/web/node_modules/.playwright/real-shots).
set -euo pipefail
cd "$(dirname "$0")/../.."
OG_UID=$(id -u) OG_GID=$(id -g) OG_E2E_KEY=$(openssl rand -hex 32)
OG_SHOTS=${OG_SHOTS:-$PWD/apps/web/node_modules/.playwright/real-shots}
export OG_UID OG_GID OG_E2E_KEY OG_SHOTS
mkdir -p "$OG_SHOTS"
project="og-e2e-real-$$"
if [ -n "${OG_IMAGE:-}" ]; then
  # The all-in-one image (infra/compose/e2e-image.yml): its own Postgres, api and Caddy, and the CLI inside
  # it. Only the packages the specs import are built; the app env is a file, so the second pass can drop SMTP.
  file=infra/compose/e2e-image.yml services=openglazier
  OG_APP_ENV=$(mktemp)
  export OG_APP_ENV
  printf '%s\n' 'SMTP_URL=smtp://mailpit:1025' 'MAIL_FROM=OpenGlazier Test <billing@example.com>' >"$OG_APP_ENV"
  build() { pnpm -r --filter './packages/**' build; }
  cli() { compose exec -T openglazier openglazier "$@"; }
else
  file=infra/compose/e2e-real.yml services='openglazier caddy' # openglazier waits for postgres
  build() { pnpm -w build; }
  cli() { compose exec -T openglazier node dist/cli.js "$@"; }
fi
compose() { docker compose -p "$project" -f "$file" --profile test "$@"; }
trap 'compose down -v --remove-orphans --timeout 5 >/dev/null 2>&1; [ -z "${OG_APP_ENV:-}" ] || rm -f "$OG_APP_ENV"' EXIT

[ -n "${E2E_SKIP_BUILD:-}" ] || build
# shellcheck disable=SC2086 # a list of service names
compose up -d --wait $services
OG_SETUP_TOKEN=$(cli setup-token)
export OG_SETUP_TOKEN
# phase5.spec.ts prices a design from the SAMPLE books.
cli seed-sample
compose run --rm playwright
# The same instance rebooted with no SMTP_URL: nothing reaches Mailpit and the UI says so.
export OG_NO_SMTP=1
[ -z "${OG_IMAGE:-}" ] || : >"$OG_APP_ENV"
# shellcheck disable=SC2086
compose up -d --wait $services
compose run --rm playwright
