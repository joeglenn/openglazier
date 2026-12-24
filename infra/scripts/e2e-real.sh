#!/usr/bin/env bash
# Real-API e2e: builds, boots infra/compose/e2e-real.yml under a unique project name, takes the setup
# token from the CLI, runs apps/web/e2e-real in Playwright (then phase9-no-smtp.spec.ts on the same
# instance rebooted without SMTP_URL) and removes every container, network and volume it made.
# Screenshots go to $OG_SHOTS (default: apps/web/node_modules/.playwright/real-shots).
set -euo pipefail
cd "$(dirname "$0")/../.."
OG_UID=$(id -u) OG_GID=$(id -g) OG_E2E_KEY=$(openssl rand -hex 32)
OG_SHOTS=${OG_SHOTS:-$PWD/apps/web/node_modules/.playwright/real-shots}
export OG_UID OG_GID OG_E2E_KEY OG_SHOTS
mkdir -p "$OG_SHOTS"
project="og-e2e-real-$$"
compose() { docker compose -p "$project" -f infra/compose/e2e-real.yml --profile test "$@"; }
trap 'compose down -v --remove-orphans --timeout 5 >/dev/null 2>&1' EXIT

[ -n "${E2E_SKIP_BUILD:-}" ] || pnpm -w build
compose up -d --wait postgres openglazier caddy
OG_SETUP_TOKEN=$(compose exec -T openglazier node dist/cli.js setup-token)
export OG_SETUP_TOKEN
# phase5.spec.ts prices a design from the SAMPLE books.
compose exec -T openglazier node dist/cli.js seed-sample
compose run --rm playwright
# The same instance rebooted with no SMTP_URL: nothing reaches Mailpit and the UI says so.
export OG_NO_SMTP=1
compose up -d --wait openglazier caddy
compose run --rm playwright
