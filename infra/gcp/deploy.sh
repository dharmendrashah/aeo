#!/usr/bin/env bash
# Deploys Elmo to Cloud Run: web service, a worker that runs as a scheduler-started
# job (drain mode), and a migration job. Idempotent: safe to re-run.
#
#   gcloud auth login            # once
#   ADMIN_DATABASE_URL=... infra/gcp/create-database.sh   # once: database and role on the existing Postgres
#   infra/gcp/deploy.sh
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
# The service's own URL is the one browsers use, and the app only trusts the origin it is configured with.
EXISTING_URL="$(gc run services describe "$WEB_SERVICE" --region="$REGION" --format='value(status.url)' 2>/dev/null || true)"
[ -z "$EXISTING_URL" ] || APP_URL="$EXISTING_URL"
[ -z "$PUBLIC_URL" ] || APP_URL="$PUBLIC_URL"
JOB_NAME="projects/$PROJECT/locations/$REGION/jobs/$WORKER_JOB"

say "Enabling APIs"
gc services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com cloudscheduler.googleapis.com

say "Service accounts"
for sa in "$RUNTIME_SA_NAME" "$SCHEDULER_SA_NAME"; do
  gc iam service-accounts describe "$sa@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 \
    || gc iam service-accounts create "$sa" --display-name="$sa"
done
for role in roles/secretmanager.secretAccessor; do
  gc projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$RUNTIME_SA" --role="$role" --condition=None >/dev/null
done

say "Database"
gc secrets describe DATABASE_URL >/dev/null 2>&1 \
  || { echo "DATABASE_URL secret is missing. Run infra/gcp/create-database.sh first."; exit 1; }

secret_put() { # name value
  if gc secrets describe "$1" >/dev/null 2>&1; then
    printf '%s' "$2" | gc secrets versions add "$1" --data-file=- >/dev/null
  else
    printf '%s' "$2" | gc secrets create "$1" --data-file=- --replication-policy=automatic >/dev/null
  fi
}

say "Authentik: register $APP_URL (and localhost) for the aeo application"
SERVICE_URL="${EXISTING_URL:-https://$WEB_SERVICE-$PROJECT_NUMBER.$REGION.run.app}"
python3 "$ROOT/infra/authentik/setup.py" --app-url "$APP_URL" --app-url "$SERVICE_URL" --app-url http://localhost:3410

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
gc builds submit "$ROOT" --config="$HERE/cloudbuild.yaml" --substitutions="_REPO=$REGISTRY"

COMMON_JOB="--region=$REGION --service-account=$RUNTIME_SA"

say "Migration job"
gc run jobs deploy "$MIGRATE_JOB" --image="$REGISTRY/migrate:latest" $COMMON_JOB \
  --set-secrets=DATABASE_URL=DATABASE_URL:latest --max-retries=0 --task-timeout=900s --cpu=1 --memory=1Gi
gc run jobs execute "$MIGRATE_JOB" --region="$REGION" --wait

say "Worker job (drain mode)"
gc run jobs deploy "$WORKER_JOB" --image="$REGISTRY/worker:latest" $COMMON_JOB --set-secrets="$SECRET_FLAGS" \
  --env-vars-file="$WORKER_ENV_YAML" --max-retries=0 --task-timeout=6000s --cpu=1 --memory=1Gi

say "Web service"
gc run deploy "$WEB_SERVICE" --image="$REGISTRY/web:latest" --region="$REGION" --service-account="$RUNTIME_SA" \
  --set-secrets="$SECRET_FLAGS" --env-vars-file="$ENV_YAML" \
  --port=3000 --cpu=1 --memory=1Gi --min-instances=0 --max-instances=3 --concurrency=40 --timeout=300 \
  --allow-unauthenticated

# A first deploy can only guess the URL; correct it once Cloud Run has assigned the real one.
ACTUAL_URL="$(gc run services describe "$WEB_SERVICE" --region="$REGION" --format='value(status.url)')"
if [ -z "$PUBLIC_URL" ] && [ "$ACTUAL_URL" != "$APP_URL" ]; then
  say "Switching APP_URL to the service's own URL: $ACTUAL_URL"
  python3 "$ROOT/infra/authentik/setup.py" --app-url "$ACTUAL_URL" --app-url "$APP_URL" --app-url http://localhost:3410
  gc run services update "$WEB_SERVICE" --region="$REGION" --update-env-vars="APP_URL=$ACTUAL_URL,VITE_APP_URL=$ACTUAL_URL"
  gc run jobs update "$WORKER_JOB" --region="$REGION" --update-env-vars="APP_URL=$ACTUAL_URL,VITE_APP_URL=$ACTUAL_URL"
  APP_URL="$ACTUAL_URL"
fi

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
