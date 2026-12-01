# aeo

Self-hosted [Elmo](https://github.com/elmohq/elmo) (AI visibility tracking) with Gemini as the LLM, Authentik sign-in for a team, and a Cloud Run deployment. Based on upstream Elmo, MIT licensed.

## What differs from upstream

- **Gemini provider** (`google-api`): brand onboarding, the Opportunities report and tracked answers, using Gemini with Google Search grounding. Set `ONBOARDING_LLM_TARGET=gemini:google-api` and `SCRAPE_TARGETS=gemini:google-api:<model>:online`. This is the Gemini API, not the gemini.google.com app.
- **`authentik` deployment mode**: `/auth/login` redirects to your Authentik server. Any Authentik user joins the shared organization; members of the group in `AUTHENTIK_ADMIN_GROUP` (default `authentik Admins`) become platform admins. Email and password sign-in is off.
- **Worker drain mode** (`WORKER_MODE=drain`): the worker runs as a short-lived Cloud Run Job started by Cloud Scheduler and by the web app, and exits when the queue is empty. The queue stays in Postgres (pg-boss).

## Run locally

```bash
cp .env.example .env   # then fill it in; see AGENTS.md for the minimum
docker compose build
docker compose up -d   # web on :3410, Postgres on :5439
```

Real ChatGPT, Google AI Mode and AI Overviews tracking needs a paid scraper key (see the upstream providers guide). The mention judge falls back to a cue-word stub when `TYPESAFE_API_KEY=stub`.

## Authentik

```bash
export AUTHENTIK_BASE_URL=https://auth.example.com AUTHENTIK_TOKEN=... AUTHENTIK_TEMPLATE_PROVIDER_PK=<pk>
python3 infra/authentik/setup.py --app-url http://localhost:3410 --app-url https://<your-app-host>
```

Creates or updates the `aeo` provider and application, and writes `AUTHENTIK_*` to `.env`. The callback is `<app-url>/api/auth/sso/callback/authentik`.

## Deploy

The app uses its own database and login role on an existing Postgres server (TLS on, no certificate verification because the server uses a private CA). First-time provisioning:

```bash
printf 'PROJECT=<gcp-project>\nREGION=<region>\n' > infra/gcp/local.env
gcloud auth login
ADMIN_DATABASE_URL='postgresql://admin:...@host:5432/postgres' infra/gcp/create-database.sh
infra/gcp/deploy.sh      # images, secrets, jobs, service, scheduler
```

The app is served on https://aeo.elitale.com by a Cloudflare Worker (Cloud Run cannot map a custom domain in Mumbai). The worker's origin host is supplied at deploy time:

```bash
cd infra/cloudflare
pnpm dlx wrangler@4 deploy --var ORIGIN_HOST:$(gcloud run services describe elmo-web --region=<region> --format='value(status.url)' | sed 's|https://||')
```

Releases happen automatically when a pull request merges into `main` (see below). One-time CI setup: `infra/gcp/setup-github-deploy.sh`.

## Contributing

Every change follows the same path: issue, feature branch, pull request, green CI, squash merge, automatic deploy. The rules, including the test and typing requirements, are in [AGENTS.md](AGENTS.md).
