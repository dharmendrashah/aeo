#!/usr/bin/env bash
# Deploys Elmo to Cloud Run: web service, a worker that runs as a scheduler-started
# job (drain mode), a migration job, and Cloud SQL. Idempotent: safe to re-run.
#
#   gcloud auth login            # once
#   infra/gcp/deploy.sh
#   SQL_INSTANCE=my-instance infra/gcp/deploy.sh      # use an existing Cloud SQL instance
#   CREATE_SQL=1 infra/gcp/deploy.sh                  # create a new one (elmo-pg)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=config.sh
. "$HERE/config.sh"

ENV_FILE="$ROOT/.env"
envval() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- ; }
gc() { gcloud --project="$PROJECT" --quiet "$@"; }

say "Checking gcloud auth and project $PROJECT"
gcloud auth print-access-token >/dev/null || { echo "Run: gcloud auth login"; exit 1; }
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
REGISTRY="$REGION-docker.pkg.dev/$PROJECT/$AR_REPO"
APP_URL="https://$WEB_SERVICE-$PROJECT_NUMBER.$REGION.run.app"
[ -z "${APP_URL_OVERRIDE:-}" ] || APP_URL="$APP_URL_OVERRIDE"
JOB_NAME="projects/$PROJECT/locations/$REGION/jobs/$WORKER_JOB"

say "Enabling APIs"
gc services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com sqladmin.googleapis.com cloudscheduler.googleapis.com

say "Service accounts"
for sa in "$RUNTIME_SA_NAME" "$SCHEDULER_SA_NAME"; do
  gc iam service-accounts describe "$sa@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 \
    || gc iam service-accounts create "$sa" --display-name="$sa"
done
for role in roles/cloudsql.client roles/secretmanager.secretAccessor; do
  gc projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$RUNTIME_SA" --role="$role" --condition=None >/dev/null
done

say "Cloud SQL"
if [ -z "$SQL_INSTANCE" ]; then
  if [ "${CREATE_SQL:-0}" = 1 ]; then
    SQL_INSTANCE="elmo-pg"
    gc sql instances describe "$SQL_INSTANCE" >/dev/null 2>&1 || \
      gc sql instances create "$SQL_INSTANCE" --database-version=POSTGRES_18 --edition=ENTERPRISE \
        --tier="$SQL_TIER" --region="$REGION" --storage-auto-increase
  else
    echo "Set SQL_INSTANCE to an existing instance, or CREATE_SQL=1. Instances in $PROJECT:"
    gc sql instances list --format='table(name,databaseVersion,region,settings.tier)'
    exit 1
  fi
fi
SQL_CONN="$PROJECT:$REGION:$SQL_INSTANCE"
gc sql databases describe "$DB_NAME" --instance="$SQL_INSTANCE" >/dev/null 2>&1 \
  || gc sql databases create "$DB_NAME" --instance="$SQL_INSTANCE"

secret_put() { # name value
  if gc secrets describe "$1" >/dev/null 2>&1; then
    printf '%s' "$2" | gc secrets versions add "$1" --data-file=- >/dev/null
  else
    printf '%s' "$2" | gc secrets create "$1" --data-file=- --replication-policy=automatic >/dev/null
  fi
}
if ! gc secrets describe elmo-db-password >/dev/null 2>&1; then
  DB_PASSWORD="$(openssl rand -hex 24)"
  secret_put elmo-db-password "$DB_PASSWORD"
  gc sql users describe "$DB_USER" --instance="$SQL_INSTANCE" >/dev/null 2>&1 \
    && gc sql users set-password "$DB_USER" --instance="$SQL_INSTANCE" --password="$DB_PASSWORD" \
    || gc sql users create "$DB_USER" --instance="$SQL_INSTANCE" --password="$DB_PASSWORD"
  secret_put DATABASE_URL "postgres://$DB_USER:$DB_PASSWORD@/$DB_NAME?host=/cloudsql/$SQL_CONN"
fi

say "Authentik: register $APP_URL (and localhost) for the aeo application"
python3 "$ROOT/scripts/authentik-setup.py" --app-url "$APP_URL" --app-url http://localhost:3410

say "Secrets"
for key in $SECRET_KEYS; do
  value="$(envval "$key")"
  [ -n "$value" ] || { echo "missing $key in $ENV_FILE"; exit 1; }
  secret_put "$key" "$value"
done
SECRET_FLAGS="DATABASE_URL=DATABASE_URL:latest"
for key in $SECRET_KEYS; do SECRET_FLAGS="$SECRET_FLAGS,$key=$key:latest"; done

say "Environment file"
ENV_YAML="$(mktemp)"
{
  for key in $PLAIN_ENV_KEYS; do
    value="$(envval "$key")"
    [ -z "$value" ] || printf '%s: "%s"\n' "$key" "$value"
  done
  printf 'APP_URL: "%s"\nVITE_APP_URL: "%s"\n' "$APP_URL" "$APP_URL"
  printf 'WORKER_JOB_NAME: "%s"\n' "$JOB_NAME"
} > "$ENV_YAML"
WORKER_ENV_YAML="$(mktemp)"
{ grep -v '^WORKER_JOB_NAME' "$ENV_YAML"; echo 'WORKER_MODE: "drain"'; } > "$WORKER_ENV_YAML"

say "Building images (Cloud Build)"
gc artifacts repositories describe "$AR_REPO" --location="$REGION" >/dev/null 2>&1 \
  || gc artifacts repositories create "$AR_REPO" --repository-format=docker --location="$REGION"
gc builds submit "$ROOT/elmo" --config="$HERE/cloudbuild.yaml" --substitutions="_REPO=$REGISTRY"

COMMON_JOB="--region=$REGION --service-account=$RUNTIME_SA --set-cloudsql-instances=$SQL_CONN"

say "Migration job"
gc run jobs deploy "$MIGRATE_JOB" --image="$REGISTRY/migrate:latest" $COMMON_JOB \
  --set-secrets=DATABASE_URL=DATABASE_URL:latest --max-retries=0 --task-timeout=900s --cpu=1 --memory=1Gi
gc run jobs execute "$MIGRATE_JOB" --region="$REGION" --wait

say "Worker job (drain mode)"
gc run jobs deploy "$WORKER_JOB" --image="$REGISTRY/worker:latest" $COMMON_JOB --set-secrets="$SECRET_FLAGS" \
  --env-vars-file="$WORKER_ENV_YAML" --max-retries=0 --task-timeout=6000s --cpu=1 --memory=1Gi

say "Web service"
gc run deploy "$WEB_SERVICE" --image="$REGISTRY/web:latest" --region="$REGION" --service-account="$RUNTIME_SA" \
  --set-cloudsql-instances="$SQL_CONN" --set-secrets="$SECRET_FLAGS" --env-vars-file="$ENV_YAML" \
  --port=3000 --cpu=1 --memory=1Gi --min-instances=1 --max-instances=3 --concurrency=40 --timeout=300 \
  --allow-unauthenticated

say "Letting web and the scheduler start the worker job"
for sa in "$RUNTIME_SA" "$SCHEDULER_SA"; do
  gc run jobs add-iam-policy-binding "$WORKER_JOB" --region="$REGION" --member="serviceAccount:$sa" --role=roles/run.invoker >/dev/null
done

say "Scheduler tick ($TICK_CRON)"
TICK_URI="https://run.googleapis.com/v2/$JOB_NAME:run"
if gc scheduler jobs describe "$SCHEDULER_JOB" --location="$REGION" >/dev/null 2>&1; then verb=update; else verb=create; fi
gc scheduler jobs "$verb" http "$SCHEDULER_JOB" --location="$REGION" --schedule="$TICK_CRON" --time-zone=UTC \
  --uri="$TICK_URI" --http-method=POST --message-body='{}' \
  --oauth-service-account-email="$SCHEDULER_SA" --oauth-token-scope=https://www.googleapis.com/auth/cloud-platform

rm -f "$ENV_YAML" "$WORKER_ENV_YAML"
say "Done: $APP_URL"
