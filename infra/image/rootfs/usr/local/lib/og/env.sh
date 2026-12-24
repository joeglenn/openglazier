# Sourced by app/run, migrate, openglazier, og-backup and og-restore.
# shellcheck shell=sh
export OG_DATA=/data OG_CONFIG_DIR=/data/config STORAGE_FS_ROOT=/data/files BACKUP_DIR=/data/backups
export PGHOST=/run/postgresql PGDATABASE=openglazier PGUSER=openglazier
PGPASSWORD=$(cat /data/config/db-password)
export PGPASSWORD
# The password is hex, so it needs no URL escaping.
export DATABASE_URL="postgresql://openglazier:$PGPASSWORD@localhost/openglazier?host=/run/postgresql&connection_limit=10"
export CHROMIUM_PATH=/usr/lib/chromium/chromium-headless-shell
export BACKUP_COMMAND=/usr/local/bin/og-backup
