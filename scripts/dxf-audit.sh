#!/usr/bin/env bash
# Audits our DXF output and the fixtures with ezdxf 1.4.5 in Docker (CI runs audit.py in a venv).
# Usage: bash scripts/dxf-audit.sh [files...]   (from anywhere; paths are relative to the repo root)
set -euo pipefail
cd "$(dirname "$0")/.."
exec docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/w -w /w python:3.12-slim \
  sh -c 'pip install -q --root-user-action=ignore --disable-pip-version-check --no-warn-script-location ezdxf==1.4.5 && python scripts/dxf/audit.py "$@"' audit "$@"
