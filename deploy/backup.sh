#!/bin/sh
# Daily database backup. Keeps the last 7 dumps in ./backups.
# Add to cron on the server:  0 3 * * *  cd /path/to/TranslateLanguage/deploy && ./backup.sh
set -eu
cd "$(dirname "$0")"
mkdir -p backups
docker compose -f compose.prod.yml --env-file .env exec -T postgres   pg_dump -U translate translate | gzip > "backups/translate-$(date +%F).sql.gz"
ls -1t backups/translate-*.sql.gz | tail -n +8 | xargs -r rm --
