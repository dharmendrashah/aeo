#!/usr/bin/env bash
# Builds the images for one commit and rolls them out: migrate, worker job, web.
# Run by .github/workflows/deploy.yaml on every merge to main. Needs infra/gcp/deploy.sh
# to have been run once (it creates the jobs, service, secrets and database).
#
#   PROJECT=... REGION=... IMAGE_TAG=<sha> infra/gcp/release.sh
#
# A web revision that fails to start never receives traffic, so the previous one
# keeps serving. To roll back after a bad release:
#   gcloud run services update-traffic elmo-web --region=$REGION --to-revisions=<previous>=100
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=config.sh
. "$HERE/config.sh"

TAG="${IMAGE_TAG:-$(git -C "$ROOT" rev-parse HEAD)}"
REGISTRY="$REGION-docker.pkg.dev/$PROJECT/$AR_REPO"
gc() { gcloud --project="$PROJECT" --quiet "$@"; }

say "Building images for $TAG"
# An explicit staging directory spares the deployer a project-wide bucket listing.
gc builds submit "$ROOT" --config="$HERE/cloudbuild.yaml" --substitutions="_REPO=$REGISTRY,_TAG=$TAG" \
  --gcs-source-staging-dir="gs://${PROJECT}_cloudbuild/source"

say "Migrating the database"
gc run jobs update "$MIGRATE_JOB" --region="$REGION" --image="$REGISTRY/migrate:$TAG"
gc run jobs execute "$MIGRATE_JOB" --region="$REGION" --wait

say "Updating the worker job"
gc run jobs update "$WORKER_JOB" --region="$REGION" --image="$REGISTRY/worker:$TAG"

say "Rolling out the web service"
gc run deploy "$WEB_SERVICE" --region="$REGION" --image="$REGISTRY/web:$TAG"

URL="$(gc run services describe "$WEB_SERVICE" --region="$REGION" --format='value(status.url)')"
say "Checking $URL/api/health"
for attempt in 1 2 3 4 5 6; do
  if curl -fsS --max-time 20 "$URL/api/health" >/dev/null; then
    say "Released $TAG to $URL"
    exit 0
  fi
  echo "not ready (attempt $attempt)"; sleep 10
done
echo "Health check failed for $URL" >&2
exit 1
