#!/usr/bin/env bash
# One-time setup so GitHub Actions can deploy without stored keys, using Workload
# Identity Federation. Only workflows on the main branch of GITHUB_REPO can
# assume the deployer service account.
#
#   gcloud auth login
#   GITHUB_REPO=owner/name infra/gcp/setup-github-deploy.sh
#
# Writes the repository variables the deploy workflow reads when `gh` is logged in;
# otherwise prints them.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=config.sh
. "$HERE/config.sh"

GITHUB_REPO="${GITHUB_REPO:?set GITHUB_REPO=owner/name}"
DEPLOY_SA_NAME="elmo-deployer"
DEPLOY_SA="$DEPLOY_SA_NAME@$PROJECT.iam.gserviceaccount.com"
WIF_POOL="github"
WIF_PROVIDER="aeo-repo"
gc() { gcloud --project="$PROJECT" --quiet "$@"; }

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
BUILD_SA="$PROJECT_NUMBER-compute@developer.gserviceaccount.com"

say "Enabling APIs"
gc services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
  cloudbuild.googleapis.com run.googleapis.com artifactregistry.googleapis.com

say "Deployer service account"
gc iam service-accounts describe "$DEPLOY_SA" >/dev/null 2>&1 \
  || gc iam service-accounts create "$DEPLOY_SA_NAME" --display-name="GitHub Actions deployer"
for role in roles/cloudbuild.builds.editor roles/run.developer roles/artifactregistry.writer \
  roles/storage.objectAdmin roles/serviceusage.serviceUsageConsumer; do
  gc projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$DEPLOY_SA" --role="$role" --condition=None >/dev/null
done
# Deploying a Cloud Run revision, and submitting a build, act as these accounts.
for target in "$RUNTIME_SA" "$BUILD_SA"; do
  gc iam service-accounts add-iam-policy-binding "$target" \
    --member="serviceAccount:$DEPLOY_SA" --role=roles/iam.serviceAccountUser >/dev/null
done

# gcloud builds submit reads the source bucket's metadata, which object-level roles don't cover.
gcloud storage buckets add-iam-policy-binding "gs://${PROJECT}_cloudbuild" \
  --member="serviceAccount:$DEPLOY_SA" --role=roles/storage.admin --project="$PROJECT" >/dev/null 2>&1 \
  || echo "Note: gs://${PROJECT}_cloudbuild does not exist yet; re-run this script after the first build."

say "Workload Identity pool for GitHub"
gc iam workload-identity-pools describe "$WIF_POOL" --location=global >/dev/null 2>&1 \
  || gc iam workload-identity-pools create "$WIF_POOL" --location=global --display-name="GitHub"
if gc iam workload-identity-pools providers describe "$WIF_PROVIDER" --location=global --workload-identity-pool="$WIF_POOL" >/dev/null 2>&1; then
  verb=update-oidc
else
  verb=create-oidc
fi
gc iam workload-identity-pools providers "$verb" "$WIF_PROVIDER" --location=global --workload-identity-pool="$WIF_POOL" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository=='$GITHUB_REPO' && assertion.ref=='refs/heads/main'"

gc iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$WIF_POOL/attribute.repository/$GITHUB_REPO" >/dev/null

PROVIDER="projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$WIF_POOL/providers/$WIF_PROVIDER"
say "Repository variables"
set_var() {
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    gh variable set "$1" --repo "$GITHUB_REPO" --body "$2" && echo "set $1"
  else
    echo "$1=$2"
  fi
}
set_var GCP_WORKLOAD_IDENTITY_PROVIDER "$PROVIDER"
set_var GCP_SERVICE_ACCOUNT "$DEPLOY_SA"
set_var GCP_PROJECT "$PROJECT"
set_var GCP_REGION "$REGION"
say "Done. The next merge to main deploys."
