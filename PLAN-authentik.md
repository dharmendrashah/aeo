# aeo multi-user via Authentik (plan)

Status: implemented (see README); admin = Authentik group "authentik Admins", no break-glass local admin. Decisions from the user are marked [decided].

## Verified against staging Authentik (read-only, token `AUTHENTIK_TOKEN` from planner/.env, user `akadmin`, soni@elitale.com, superuser)

- Provider 3 = `automatedLinkedIn`: public PKCE client, bound to application `automatedlinkedin`.
  A provider serves one application and its issuer comes from the app slug, so `aeo` cannot share provider 3. [decided: new provider modelled on it]
- Existing apps: `automatedlinkedin` (provider 3), `crm` (provider 8), `daybook` (provider 7). 3 users.
- `crm` is the precedent to copy: confidential client, grants authorization_code + refresh_token, flows
  `default-provider-authorization-implicit-consent` (c26595b0-...) and `default-provider-invalidation-flow` (006d9cb6-...),
  callback `<url>/api/auth/sso/callback/authentik`, better-auth sso with PKCE and `client_secret_post`.
- No custom `groups` scope mapping exists. Not needed: access is "any Authentik user". [decided]

## 1. Authentik objects (via API, no new server) [decided]

1. OAuth2 provider `aeo`: confidential, client_id `aeo`, generated secret, issuer_mode per_provider, sub_mode hashed_user_id,
   include_claims_in_id_token, grants authorization_code + refresh_token, same flows and signing key as provider 8/3,
   scope mappings openid, email, profile, offline_access.
   Redirect URIs: `http://localhost:3410/api/auth/sso/callback/authentik` (authorization),
   `http://localhost:3410/` (logout). [decided: local only]
2. Application `aeo` (slug `aeo`, launch URL http://localhost:3410/) bound to that provider. No group policy. [decided: any Authentik user]
3. Idempotent script `aeo/scripts/authentik-setup.sh` (create-or-update by client_id/slug) so it can be re-run; secret written only to `aeo/.env`.
4. Issuer becomes `https://auth.staging.elitale.com/application/o/aeo/`.

Open point: any Authentik user includes accounts made through the shared automatedLinkedIn sign-up flow.

## 2. Elmo code (branch `local/authentik` off `local/gemini`)

- New deployment mode `authentik`: features like `cloud` but billing/Stripe off, `selfServeSignup` true, `canCreateBrands` true,
  `canCreateOrganizations` false, `teamInvites` false, entitlements unlimited. [decided: no limits]
  Touch points: `DeploymentMode` type, `FEATURES_BY_MODE`, `VALIDATED_MODES`/env-registry, `config.ts` (`canRegister`),
  `login.tsx`, `nav-user.tsx`, `entry-route.ts`, `__root.tsx`, `use-deployment-features.ts`, smoke-deployment-mode script.
- `getAuthentikAuthOptions()` (new file in `packages/deployment/src/auth-hooks/authentik.ts`):
  - email/password and sign-up disabled; better-auth `sso.defaultSSO` provider `authentik` from discovery of `AUTHENTIK_ISSUER`, PKCE, client_secret_post, scopes openid profile email.
  - `provisionUser`: `ensureMembership(user, SHARED_ORG_ID, "member")`. [decided: one shared org]
    Members can read/create/update/delete brands and generate reports (see `memberRole`), so everyone shares one workspace.
  - Authentik superusers (`is_superuser`/group `authentik Admins`) are the exception candidate for platform `admin`: decide below.
- Shared org: reuse the existing local org (`provisionLocalOrg`, id `LOCAL_ORG.id`), created at first start if missing,
  so the existing `elmo` brand stays visible to everyone.
- UI: login auto-redirects to Authentik via the `SSOLogin` component (providerId `authentik`); logout calls Authentik `end_session_endpoint`;
  hide change-password; remove the local email/password form.
- Env: `AUTHENTIK_ISSUER`, `AUTHENTIK_CLIENT_ID`, `AUTHENTIK_CLIENT_SECRET` added to env-registry, `turbo.json`, `apps/web/src/env.d.ts`.
- Tests: first-login provisioning (membership created once, idempotent), disabled email sign-up, mode feature table, env requirement.

## 3. Local run

- `.env`: `DEPLOYMENT_MODE=authentik`, the three Authentik vars, `APP_URL=http://localhost:3410` (unchanged).
- `docker compose build && up -d`.
- Existing local admin (`admin@aeo.local`) stops being able to sign in (email/password off); its org and brand stay and
  soni@elitale.com joins that org on first login. Worker is unaffected.

## 4. Verification

1. `pnpm test` in `packages/config` and `packages/lib`, typecheck for web/deployment.
2. `curl` the OIDC discovery for `/application/o/aeo/`.
3. Browser: http://localhost:3410 -> Authentik login -> back to /app, sees brand `elmo`; second Authentik user also lands in the same org.
4. Logout ends the Authentik session.
5. automatedLinkedIn, crm and daybook logins unaffected (only new objects are created).

## Risks

- Shared Authentik instance: `aeo` provider/app are additive, no existing object is edited.
- Anyone with an Authentik account, including self-sign-ups from automatedLinkedIn, can sign in and add brands that spend the Gemini key (no limits chosen).
- One shared org: no isolation between users, any member can edit or delete any brand.
- Client secret stored only in `aeo/.env` (gitignored).
- Rollback: delete the `aeo` application and provider in Authentik, set `DEPLOYMENT_MODE=local`, switch branch.

## Still to decide

- Platform admin role: map Authentik superusers (soni@elitale.com) to Elmo `admin`, or leave everyone as org members?
- Keep a break-glass local email/password admin? Default: no.
