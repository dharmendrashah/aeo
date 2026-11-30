# aeo — local Elmo (AEO/GEO tracker) with Gemini

- `elmo/` — clone of https://github.com/elmohq/elmo, branch `local/authentik` (on top of `local/gemini`): a `google-api` provider (Gemini) and an `authentik` deployment mode.
- `scripts/authentik-setup.py` — idempotent: creates the `aeo` provider + application in the staging Authentik and writes `AUTHENTIK_*` to `.env`.
- `.env` — local config (gitignored). Reuses `GOOGLE_GENERATIVE_AI_API_KEY` from the planner/crm projects.
- `docker-compose.yaml` — builds web, worker and db-migrate from `./elmo`, plus Postgres.
  Web: http://localhost:3410 · Postgres: localhost:5439 (chosen to avoid 3000/5432/5433/5434).

## Run

```bash
cd ~/work/elitale/aeo
docker compose build      # first build is slow (large pnpm install)
docker compose up -d
docker compose logs -f web worker
```

## What uses Gemini

- Brand onboarding and the Opportunities report: `ONBOARDING_LLM_TARGET=gemini:google-api`, model `gemini-3.5-flash` with Google Search grounding.
- Tracking target: `SCRAPE_TARGETS=gemini:google-api:gemini-3.5-flash:online`. This is the Gemini *API* with search grounding, not the gemini.google.com consumer app.
- Not covered: real ChatGPT / Google AI Mode / AI Overviews scraping needs a paid scraper (Cloro, DataForSEO, ...). Add its key and a `SCRAPE_TARGETS` entry to `.env`.
- Mention/sentiment judge: `TYPESAFE_API_KEY=stub` uses cue-word heuristics (free, lower quality). For the real Jev judge set a TypeSafe or OpenRouter key and remove `stub`.

## Sign-in (Authentik)

`DEPLOYMENT_MODE=authentik`: `/auth/login` redirects to https://auth.staging.elitale.com (application `aeo`). Any Authentik user can sign in and joins the shared organization `default`; members of the Authentik group `authentik Admins` (override with `AUTHENTIK_ADMIN_GROUP`) become platform admins. Email/password sign-in is off. Callback: `http://localhost:3410/api/auth/sso/callback/authentik`.
To change the URL: `python3 scripts/authentik-setup.py --app-url https://your-host` and update `APP_URL`/`VITE_APP_URL` in `.env`.

## Google Cloud (Cloud Run, scheduler-started worker)

Branch `local/cloudrun` of `elmo/` adds worker **drain mode** (`WORKER_MODE=drain`): the worker runs as a Cloud Run Job, works through the pg-boss queue and exits once nothing is runnable (default 30 s idle). Cloud Scheduler starts it every 5 minutes (`elmo-tick`), and the web app starts it immediately when a person queues something (`WORKER_JOB_NAME`). No Pub/Sub: the queue is Postgres. Only one drain run works at a time (advisory lock). Local docker compose still uses the always-on worker.

```bash
gcloud auth login                                   # once, as soni@elitale.com
SQL_INSTANCE=<existing-instance> infra/gcp/deploy.sh   # or CREATE_SQL=1 to create elmo-pg (Postgres 18)
```

Creates in `automate-linkedin-511215` / `asia-south1`: Artifact Registry repo, Cloud Build images, Secret Manager secrets, `elmo-migrate` and `elmo-worker` Cloud Run Jobs, `elmo-web` service (min 1 instance), the `elmo-tick` scheduler job, and registers the Cloud Run URL on the Authentik `aeo` application.
