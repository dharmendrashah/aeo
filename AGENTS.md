# AGENTS.md

## What this is

This repository (`aeo`) is a fork of upstream Elmo, deployed as a multi-user app. It adds a Gemini provider (`google-api`), an `authentik` deployment mode (OIDC sign-in, shared organization) and a worker drain mode for Cloud Run. Everything below describes the code base as a whole.

Elmo is an open-source AI visibility platform (Answer Engine Optimization): it tracks how AI answer engines like ChatGPT, Claude, Perplexity, Gemini, and Google AI Overviews mention, cite, and describe brands. It is a **pnpm + Turborepo monorepo** on **Node.js 24** (enforced via `engines`), **TypeScript**, and **PostgreSQL**.

- `apps/web` — product dashboard (TanStack Start + Vite, port 3000)
- `apps/worker` — pg-boss background jobs (AI evaluations, citation tracking, reports)
- `apps/www` — marketing site, docs, and blog (port 3001)
- `apps/cli` — `@elmohq/cli`, the Docker Compose deployment CLI
- `packages/lib` — shared logic and the Drizzle schema/migrations
- `packages/ui` — shared shadcn-based UI components
- `packages/docs` — user-facing docs content (MDX), rendered by `apps/www`
- `packages/deployment` — deployment-mode config, per-mode auth hooks, cloud billing/email
- `packages/config` — env validation and shared constants/types
- `packages/api-spec` — OpenAPI spec
- `e2e/` — Playwright end-to-end tests

Full setup instructions are in the developer guide at `packages/docs/content/docs/developer-guide/`.

## Commands

- `pnpm dev` — all dev servers (turbo)
- `pnpm test` — Vitest unit tests
- `pnpm build` — build all packages
- `pnpm format` — Biome format
- `pnpm lint` — Biome check (errors only; warnings are not gated)
- `pnpm lint:fix` — apply everything Biome can fix on its own
- E2E tests need Playwright browsers (`pnpm exec playwright install`) and a running app; they are separate from unit tests
- shadcn components: always install with the CLI (`pnpm dlx shadcn@latest add <component>`, from `packages/ui` or `apps/www` — each has its own `components.json`) — never hand-create them

Run the unit tests of the package you are changing as you work. Before opening a pull request, run everything CI runs: `pnpm lint`, `pnpm lint:strict`, `pnpm test`, `pnpm test:scripts`, `pnpm check-types:ci`, and the type check of each package you touched. `pnpm lint:fix` handles most formatting. Never silence a lint error with `biome-ignore` — fix the code.

## Tests

Every source file is covered by unit tests, and every user-facing behavior by an end-to-end test.

- **Unit tests** sit beside the file as `<name>.test.ts` (or `.test.tsx`) and run with Vitest; the CI scripts under `scripts/ci` use `node:test`. Cover the public behavior of the file: business rules, edge cases and failure modes, plus a regression test for every bug fix. Do not test internal helpers, markup shape or configuration objects unless that form is a supported contract. A refactor that preserves behavior must not need test changes.
- **End-to-end tests** live in `e2e/tests` (Playwright, by deployment mode and `shared`) and `e2e/bruno` (API). A change to a route in `apps/web/src/routes` or a server function in `apps/web/src/server` comes with an e2e change that exercises it as a user would.
- Write the failing test first, then the code. Tests must be deterministic: no network, no real providers (use the `stub` provider), no dependence on time or ordering.

CI enforces this on the files a pull request changes (`pnpm policy:tests`):

1. each changed source file has a sibling unit test;
2. a pull request that changes source also adds or updates a test;
3. a change to user-facing code also changes something under `e2e/tests` or `e2e/bruno`.

Generated files, declarations, barrels, type-only and constants files, migrations, shadcn components and `apps/www` are exempt. Code that predates this policy is not blocked, but it must meet it the first time it is touched. If a rule genuinely does not apply, add a line `Test-Exemption: <reason>` to the pull request description; the reason is reviewed like any other part of the change. Coverage percentages are not measured yet.

## Typing and design

- TypeScript is strict. Do not add `any`, non-null assertions (`!`), `@ts-ignore` or `@ts-expect-error`; use `unknown` and narrow it, or model the type. CI rejects new ones in changed files (`pnpm lint:strict`). Prefer `readonly`, discriminated unions and exhaustive `switch` statements.
- New standalone code (scripts, packages) enables the stricter flags used in `scripts/ci/tsconfig.json`: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noUnusedLocals`, `noUnusedParameters`.
- SOLID, KISS, YAGNI. One reason to change per module; depend on small interfaces, not concrete I/O; keep the pure decision logic separate from the thin code that reads files, env or the network, so the logic is unit-testable. Build what the issue asks for, not what it might need later.
- Follow the existing layout: shared logic in `packages/lib`, configuration and env contracts in `packages/config`, deployment-mode behavior in `packages/deployment`, app-specific code in `apps/*`, tests beside the code, end-to-end tests in `e2e`. Create a new package only when two apps need the code.

## Package management and supply-chain security

- **Always use pnpm.** Never install or run dependencies with npm, yarn, or `npx` — that sidesteps the workspace's protections.
- A dependency that more than one package uses is versioned once, in the `catalog` in `pnpm-workspace.yaml`, and each package depends on it as `"catalog:"`. Peer dependency ranges stay as written: they state compatibility, not the version we install.
- This repo enforces [pnpm supply-chain security](https://pnpm.io/supply-chain-security) via `pnpm-workspace.yaml`: `minimumReleaseAge` (a multi-day cooldown on new releases), `trustPolicy: no-downgrade`, `blockExoticSubdeps`, and an `allowBuilds` allowlist for install scripts.
- **Never weaken or bypass these controls**: don't add `minimumReleaseAgeExclude` entries, don't flip packages to `true` in `allowBuilds`, don't suppress `pnpm audit` advisories, and don't remove `overrides` (many are scoped security patches or dedup anchors). If an install fails because of these controls, that is the system working — report it instead of working around it.

## Environment

`.env` must exist at **both** the repo root and `apps/web/.env` (Vite reads its project root; the worker reads `apps/web/.env` via `--env-file`). Minimum for local mode: `DATABASE_URL`, `DEPLOYMENT_MODE=local`, `BETTER_AUTH_SECRET`, `ELMO_ENCRYPTION_KEY` (`openssl rand -base64 32`), `APP_URL`/`VITE_APP_URL`, `DISABLE_TELEMETRY=1`, and `SCRAPE_TARGETS` plus the keys of the providers it names. Env validation also requires one direct LLM key (`OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, or `MISTRAL_API_KEY`) for onboarding and the Opportunities report, and the worker needs `TYPESAFE_API_KEY`, or `OPENROUTER_API_KEY` to call Jev through OpenRouter (Jev judges mentions and sentiment). For UI-only work, `SCRAPE_TARGETS=stub:stub`, `ONBOARDING_LLM_TARGET=stub:stub` and `TYPESAFE_API_KEY=stub` need no keys at all.

## Git workflow

Every change travels the same path: **issue, feature branch, pull request, green CI, squash merge, automatic deploy.**

1. **Issue first.** Open an issue (feature or bug template) with a goal and acceptance criteria. Each criterion should map to a test.
2. **Branch from an up-to-date `main`**: `<type>/<issue-number>-<short-description>`, for example `feat/12-report-export`. Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `ci`, `perf`, `build`. One issue per branch.
3. **Commit as you go**: small, atomic commits written as Conventional Commits (`feat(web): paginate top cited domains`). Don't rewrite pushed history.
4. **Open a pull request into `main`** titled as a Conventional Commit (72 characters or fewer; it becomes the squashed commit subject), with `Closes #<issue>` in the description and the checklist completed.
5. **CI must pass.** Required checks: `Build`, `E2E Integration Tests`, `Scheduling Policy Verification`, `Smoke Tests` and `Policy` (branch name, title, linked issue, test policy, strict typing). The `PR Policy` workflow enforces the conventions in steps 2 to 4.
6. **Squash-merge.** Merge commits and rebase merges are disabled; the branch is deleted on merge. Nobody pushes to `main` directly.
7. **Merging to `main` deploys** to Cloud Run (`.github/workflows/deploy.yaml`, `infra/gcp/release.sh`): build, migrate, roll out, health check. A failed deploy is fixed forward with a new issue and branch, or rolled back with the command in `release.sh`.

- Don't bump package versions. This fork is not published, so there are no changesets.
- Don't add coding-agent attribution (such as "Generated with …" lines or `Co-Authored-By` trailers) to commit messages or PR descriptions.
- Migrations: from `packages/lib`, `pnpm exec drizzle-kit migrate` runs only in the deployed `migrate` job; never run it against a shared database by hand unless explicitly instructed.

## Private data

- Unless explicitly authorized, never put identifying information or non-public stats into a PR description, commit message, issue or PR comment, or any committed text (code, comments, tests, fixtures, docs, changesets). This covers anything you get from MCP servers, databases, or APIs you've been given access to, including the GitHub API.
- That includes conversion rates, customer or user names, emails, and domains, revenue and billing figures, cloud usage amounts, traffic numbers, names of private repositories, internal projects, services, or infrastructure, and any other non-public information. Describe the change in general terms or use made-up placeholder data instead.
- This repo is public. Before running `gh pr create`, `gh pr edit`, `gh pr comment`, `gh issue`, or `git commit`, reread the text against this list and strip anything you learned while investigating that isn't already public. Notes from your investigation are the usual source of leaks.

## Comments and docs

- Adding code comments should be rare. Default to writing none; good names and clear code are the documentation.
- Add a comment only when it explains a non-obvious **why** or context the code can't show (a workaround, a surprising constraint, an external quirk). Never restate what the code already says, and don't add section labels, docstrings that echo the signature, or narration of your change.
- The same applies to docs and this file: never write down what's already derivable from the repo (what a file imports, what a script runs, how code is structured).
- Don't describe prior behavior ("previously this did X") and don't reference GitHub issues or tickets in code — that context belongs in the commit message or PR.

## Copy and UI text

- Use APA Style title case for all non-prose text: titles, headings, buttons, links used as actions, nav items, tabs, form labels, table headers, and chart titles.
- Sentences and prose stay in sentence case.
- Elmo has no dark mode. Never design or implement anything for one.
