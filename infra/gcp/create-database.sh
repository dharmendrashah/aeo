#!/usr/bin/env bash
# Creates the app's database and a dedicated login role on an EXISTING Postgres
# server, and stores the app's connection URL in Secret Manager as DATABASE_URL.
# Safe to re-run: the role's password is kept stable, an existing database is left alone.
#
#   ADMIN_DATABASE_URL='postgresql://admin:...@host:5432/postgres' infra/gcp/create-database.sh
#
# The admin URL is only used here and is never stored.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=config.sh
. "$HERE/config.sh"

: "${ADMIN_DATABASE_URL:?set ADMIN_DATABASE_URL to an admin connection URL}"
export APP_DATABASE="${APP_DATABASE:-aeo}" APP_ROLE="${APP_ROLE:-aeo}"
gc() { gcloud --project="$PROJECT" --quiet "$@"; }
cli() { pnpm --silent exec tsx "$HERE/database-url.ts" "$@"; }

gc services enable secretmanager.googleapis.com >/dev/null

if gc secrets describe aeo-db-password >/dev/null 2>&1; then
  APP_PASSWORD="$(gc secrets versions access latest --secret=aeo-db-password)"
else
  # The suffix satisfies servers that require upper, lower, digit and symbol characters.
  APP_PASSWORD="$(openssl rand -hex 24)Aa1-"
  printf '%s' "$APP_PASSWORD" | gc secrets create aeo-db-password --data-file=- --replication-policy=automatic >/dev/null
fi
export APP_PASSWORD

say "Creating role $APP_ROLE and database $APP_DATABASE"
PGPASSWORD="$(cli admin-password)"
export PGPASSWORD
CONNINFO="$(cli admin-args)"
if command -v psql >/dev/null 2>&1; then
  cli sql | psql "$CONNINFO" -v ON_ERROR_STOP=1 -q
else
  cli sql | docker run --rm -i -e PGPASSWORD postgres:18-alpine psql "$CONNINFO" -v ON_ERROR_STOP=1 -q
fi

say "Storing DATABASE_URL in Secret Manager"
URL="$(cli url)"
if gc secrets describe DATABASE_URL >/dev/null 2>&1; then
  printf '%s' "$URL" | gc secrets versions add DATABASE_URL --data-file=- >/dev/null
else
  printf '%s' "$URL" | gc secrets create DATABASE_URL --data-file=- --replication-policy=automatic >/dev/null
fi
gc secrets add-iam-policy-binding DATABASE_URL --member="serviceAccount:$RUNTIME_SA" --role=roles/secretmanager.secretAccessor >/dev/null 2>&1 || true
say "Done. Database $APP_DATABASE is ready; run infra/gcp/deploy.sh next."
