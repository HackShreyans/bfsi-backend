#!/usr/bin/env bash
# Daily database backup for Cred Manager.
#
#   ENV_FILE=.env.prod BACKUP_REMOTE=s3://my-bucket/cred-manager ./scripts/backup-db.sh
#
# ENV_FILE        env file with DATABASE_URL (default .env.dev)
# BACKUP_DIR      local folder for backups (default ../db-backups/daily)
# BACKUP_REMOTE   off-server copy: s3://bucket/path (needs aws cli) or rclone remote "name:path" (needs rclone)
# BACKUP_KEEP_DAYS  local retention in days (default 14)
#
# Schedule (server crontab, 01:30 every night):
#   30 1 * * * cd /path/to/backend && ENV_FILE=.env.prod BACKUP_REMOTE=s3://bucket/cred ./scripts/backup-db.sh >> /var/log/cred-backup.log 2>&1
#
# Restore: gunzip -c FILE.sql.gz | mysql -h HOST -u USER -p DBNAME
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env.dev}"
BACKUP_DIR="${BACKUP_DIR:-../db-backups/daily}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"

[ -f "$ENV_FILE" ] || { echo "ERROR: $ENV_FILE not found"; exit 1; }
DATABASE_URL="$(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"')"
[ -n "$DATABASE_URL" ] || { echo "ERROR: DATABASE_URL missing in $ENV_FILE"; exit 1; }

# mysql://user:password@host:port/db?params
proto_removed="${DATABASE_URL#mysql://}"
creds="${proto_removed%%@*}"
hostpart="${proto_removed#*@}"
DB_USER="${creds%%:*}"
DB_PASS="${creds#*:}"
DB_HOST="${hostpart%%[:/]*}"
DB_PORT="$(echo "$hostpart" | sed -nE 's#^[^:/]+:([0-9]+).*#\1#p')"; DB_PORT="${DB_PORT:-3306}"
DB_NAME="$(echo "$hostpart" | sed -E 's#^[^/]*/([^?]+).*#\1#')"
DB_PASS="$(python3 -c 'import sys,urllib.parse;print(urllib.parse.unquote(sys.argv[1]))' "$DB_PASS")"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y-%m-%d_%H%M)"
FILE="$BACKUP_DIR/${DB_NAME}_${STAMP}.sql.gz"

echo "[$(date)] Backing up $DB_NAME@$DB_HOST:$DB_PORT -> $FILE"
MYSQL_PWD="$DB_PASS" mysqldump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" \
  --single-transaction --routines --triggers --set-gtid-purged=OFF "$DB_NAME" | gzip -9 > "$FILE"

gzip -t "$FILE"
SIZE="$(wc -c < "$FILE" | tr -d ' ')"
[ "$SIZE" -gt 1000 ] || { echo "ERROR: backup suspiciously small ($SIZE bytes)"; exit 1; }
zcat < "$FILE" | grep -q "CREATE TABLE \`LoanAccount\`" || { echo "ERROR: backup missing LoanAccount table"; exit 1; }
echo "[$(date)] OK local backup ($SIZE bytes)"

if [ -n "${BACKUP_REMOTE:-}" ]; then
  case "$BACKUP_REMOTE" in
    s3://*) aws s3 cp "$FILE" "${BACKUP_REMOTE%/}/$(basename "$FILE")" --only-show-errors ;;
    *) rclone copy "$FILE" "$BACKUP_REMOTE" ;;
  esac
  echo "[$(date)] OK uploaded off-server to $BACKUP_REMOTE"
else
  echo "[$(date)] WARNING: BACKUP_REMOTE not set - backup is only on this machine (not off-server)"
fi

find "$BACKUP_DIR" -name "${DB_NAME}_*.sql.gz" -mtime +"$KEEP_DAYS" -print -delete
echo "[$(date)] Done"
