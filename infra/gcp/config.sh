# Shared settings for the Google Cloud scripts. Sourced, not run.
HERE_CONFIG="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Untracked, per-machine settings (PROJECT, REGION).
# shellcheck disable=SC1091
[ ! -f "$HERE_CONFIG/local.env" ] || . "$HERE_CONFIG/local.env"
PROJECT="${PROJECT:?set PROJECT (environment or infra/gcp/local.env)}"
REGION="${REGION:?set REGION (environment or infra/gcp/local.env)}"

# The public address of the app. Empty means the Cloud Run service URL.
PUBLIC_URL="${PUBLIC_URL-https://aeo.elitale.com}"

AR_REPO="elmo"
WEB_SERVICE="elmo-web"
WORKER_JOB="elmo-worker"
MIGRATE_JOB="elmo-migrate"
SCHEDULER_JOB="elmo-tick"
TICK_CRON="${TICK_CRON:-*/5 * * * *}"

RUNTIME_SA_NAME="elmo-runtime"
SCHEDULER_SA_NAME="elmo-scheduler"
RUNTIME_SA="$RUNTIME_SA_NAME@$PROJECT.iam.gserviceaccount.com"
SCHEDULER_SA="$SCHEDULER_SA_NAME@$PROJECT.iam.gserviceaccount.com"

# Secrets taken from ../../.env and stored in Secret Manager under the same name.
SECRET_KEYS="GOOGLE_GENERATIVE_AI_API_KEY OPENAI_API_KEY ANTHROPIC_API_KEY BRIGHTDATA_API_TOKEN CLORO_API_KEY BETTER_AUTH_SECRET ELMO_ENCRYPTION_KEY AUTHENTIK_CLIENT_SECRET"

# Non-secret settings copied from ../../.env into the Cloud Run env.
PLAIN_ENV_KEYS="DEPLOYMENT_MODE DEPLOYMENT_ID APP_NAME VITE_APP_NAME DISABLE_TELEMETRY ONBOARDING_LLM_TARGET SCRAPE_TARGETS OPENAI_BASE_URL ANTHROPIC_BASE_URL TYPESAFE_API_KEY AUTHENTIK_ISSUER AUTHENTIK_CLIENT_ID"

say() { printf '\n==> %s\n' "$*"; }
