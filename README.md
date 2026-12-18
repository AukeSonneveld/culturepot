# The Culture Pot

A site where Breeze colleagues share the movies, series, books and restaurants they tried, and what they want to try next. Each item gets ranked lists, likes, ratings and comments from people you know. The full design is in [docs/design.md](docs/design.md).

Stack: Next.js (App Router, TypeScript), Postgres (Neon in production), Drizzle ORM and migrations, Auth.js with Google sign-in, Vitest. Hosted on Vercel.

## Local development

You need Node 22 and Docker.

1. Copy the example environment file:
   ```sh
   cp .env.example .env.local
   ```
2. Install dependencies:
   ```sh
   npm ci
   ```
3. Start Postgres (Docker Compose, Postgres 17 on `localhost:5433`):
   ```sh
   npm run db:up
   ```
   If Docker Hub is unavailable, point `POSTGRES_IMAGE` at another Postgres 17 image, e.g. `POSTGRES_IMAGE=my-registry/postgres:17-alpine npm run db:up`.
4. Apply the migrations to `DATABASE_URL`:
   ```sh
   npm run db:migrate
   ```
5. Load demo data: the Breeze community, six `demo-*@breeze.social` users (Anna is admin), items, records and comments. It only runs against a database on localhost, and you can rerun it.
   ```sh
   npm run db:seed
   ```
6. Generate an Auth.js secret with `npx auth secret` and make sure `.env.local` has it as `AUTH_SECRET` (one line, not empty).
7. Choose how to sign in:
   - **Without Google:** set `AUTH_DEV_LOGIN=1`. The sign-in page then lets you pick a seeded demo user. This only works in `next dev`; a production build never offers it, whatever the variable says.
   - **With Google:** set `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` from a Google OAuth client that allows `http://localhost:3000` (see [Google OAuth](#d-google-oauth) below).
8. External search works without keys locally:
   - Movies and series: leave `TMDB_READ_ACCESS_TOKEN` empty and TMDB search answers from the fixtures in `tests/fixtures/tmdb/`.
   - Books: set `EXTERNAL_FAKE=1` to answer Open Library search from `tests/fixtures/openlibrary/`. Otherwise it calls the real Open Library, which needs no key.

   Production never uses the fixtures.
9. Run the app on http://localhost:3000:
   ```sh
   npm run dev
   ```
10. Before you open a PR, run what CI runs (typecheck, lint, tests):
    ```sh
    npm run check
    ```
    The tests need the Postgres from step 3. They create and migrate their own database from `TEST_DATABASE_URL` and empty every table, so the database name must contain `test`. Vitest does not read `.env.local`: set `TEST_DATABASE_URL` in your shell if you need a different one. The default is `postgres://culturepot:culturepot@localhost:5433/culturepot_test`. Without Postgres, `ALLOW_SKIP_DB_TESTS=1 npm test` skips the integration tests.

### Changing the database schema

1. Edit `src/db/schema.ts`.
2. Generate the migration:
   ```sh
   npm run db:generate
   ```
3. Check the new SQL in `drizzle/`, then apply it locally with `npm run db:migrate`.
4. Commit the migration with your change. Production deploys run the migrations before the build (see [Neon database](#c-neon-database) for previews).
5. Make the migration work with the code that is live now. Production migrates before it builds, so the old code runs on the new schema while the deploy builds, and keeps doing so if the build fails. Add first, remove later: add a column or table in one deploy, and drop or rename the old one in a later deploy, once no live code uses it.

For a data change (rows, not schema), write it as a custom migration so the journal stays consistent: `npm run db:generate -- --custom --name=<what>`, then fill in the generated SQL file.

## Project layout

```
src/app/         Pages and routes (App Router); server actions in actions.ts
src/components/  Shared UI components
src/server/      Domain layer: items, records, ranking, comments, memberships, viewer checks
src/server/external/  TMDB and Open Library clients, plus the local fixture fake
src/db/          Drizzle schema (schema.ts) and the database client
src/lib/         Small helpers: formatting, sorting, categories, dev-login gating, contact email
src/auth.ts      Auth.js setup (Google, and demo sign-in in dev)
drizzle/         Generated SQL migrations
scripts/         migrate.ts, vercel-build.ts (Vercel's build: migrations, then next build), seed.ts, load-env.ts
tests/           unit/, integration/ (needs Postgres), fixtures/
docs/design.md   What the app does and why
```

## Go live

These steps are for Auke. The GitHub repository is https://github.com/AukeSonneveld/culturepot (public, empty). `origin` already points at it.

### a. Push the code

1. From your Mac (the sandbox can't push):
   ```sh
   git push -u origin main
   ```
2. The push includes `.github/workflows/ci.yml`. If you push over HTTPS with a personal access token, it needs the `workflow` scope (classic token) or "Workflows: read and write" (fine-grained). Otherwise GitHub refuses the push with "refusing to allow a Personal Access Token to create or update workflow". With the GitHub CLI: `gh auth refresh -s workflow`.

### b. Vercel project

1. Sign in at https://vercel.com with your GitHub account. Use the Hobby (free) plan.
2. Add New → Project → import `culturepot`. Give Vercel access to the repository if it asks.
3. Framework preset: Next.js.
4. Leave the Build Command alone: `vercel.json` in the repo sets it to `npm run vercel-build` (`scripts/vercel-build.ts`), which runs the migrations when needed and then `next build`. Production deploys always migrate; previews only with `MIGRATE_PREVIEWS=1` (step c).
5. Deploy. The first deploy fails because there is no `DATABASE_URL` yet. That's expected; you redeploy in step h.

Note the production URL Vercel gives you, e.g. `https://culturepot.vercel.app`. The steps below call its domain `<prod-domain>`.

### c. Neon database

1. In the Vercel project: Storage → Create Database → Neon (Postgres).
2. Choose which environments get the main (production) database. Never Development: see step 5.
   - **With a database branch per preview (recommended):** if the integration offers a database branch per preview deployment, turn it on, connect the main database to **Production only** (not Preview, not Development), and add `MIGRATE_PREVIEWS` = `1` for the Preview environment. Each preview then gets and migrates its own copy of the data. Because Preview has no production URL to fall back to, a preview whose branch failed to create has no `DATABASE_URL`, and its build fails instead of migrating production.
   - **Without preview branches:** connect the main database to Production and Preview, and leave `MIGRATE_PREVIEWS` unset. Previews share the production database and never migrate it; production migrates when the PR is merged. So the preview of a PR that changes the schema runs its new code against the old schema and may break where it uses the change.

   A preview build only migrates when `MIGRATE_PREVIEWS=1`; otherwise its log says "Skipping migrations".
3. Check Settings → Environment Variables: `DATABASE_URL` must be Neon's **pooled** connection string, the one whose host contains `-pooler`. The app connects from serverless functions, so it goes through Neon's connection pooler. If the integration named it differently, add `DATABASE_URL` yourself with the pooled string. Migrations use `DATABASE_URL_UNPOOLED` (the direct connection) when it is set, which the Neon integration usually adds; otherwise they use `DATABASE_URL`.
4. Optional safety net: add `PRODUCTION_DATABASE_HOST` with the host of the production database (e.g. `ep-cool-name-123456.eu-central-1.aws.neon.tech`; with or without `-pooler`, both count) for the Preview environment. A preview build that tries to migrate that host then stops with an error instead, whatever went wrong in the steps above. `npm run db:migrate` checks it anywhere except a production deploy (`VERCEL_ENV=production`), so you can also put it in `.env.local` on your Mac.
5. Keep production database URLs off your Mac. Don't connect Neon to the Development environment, and never `vercel env pull` production `DATABASE_URL`s into `.env.local`: `npm run db:migrate` and `npm run dev` would then run against production.

### d. Google OAuth

In your personal Google Cloud account (https://console.cloud.google.com):

1. Create a project, e.g. "culturepot".
2. Go to Google Auth Platform (the OAuth consent screen). Start the setup: app name "The Culture Pot", your email as support email, audience **External**.
3. Branding page:
   - Application home page: `https://<prod-domain>`
   - Privacy policy: `https://<prod-domain>/privacy`
   - Authorised domain: the full Vercel domain, e.g. `culturepot.vercel.app`. `vercel.app` alone is not accepted, because every project gets its own subdomain.
4. Data Access (scopes): only `openid`, `email` and `profile`. These are non-sensitive, so Google doesn't need to verify the app. Uploading a logo would trigger a brand review, so leave it out.
5. Audience: publish the app ("In production"), so any Google account can sign in. People without a Breeze address see a "No access yet" page.

   Auto-join checks more than the email address: someone joins Breeze only when Google's `hd` (hosted domain) claim says their account belongs to the `breeze.social` Google Workspace. A personal Google account registered with a @breeze.social address has no `hd`, so sign-in refuses it and asks for the work account. The same goes for any community's email domain.
6. Clients → Create client → Web application:
   - Authorized JavaScript origins: `https://<prod-domain>` and `http://localhost:3000`
   - Authorized redirect URIs: `https://<prod-domain>/api/auth/callback/google` and `http://localhost:3000/api/auth/callback/google`
7. Copy the client ID and client secret.

### e. Contact email

`src/lib/contact.ts` still says `[CONTACT EMAIL]`. The privacy page shows it as the address for deletion requests, and Google links to that page. Replace it with a real address in a PR before you go live.

### f. TMDB token

1. Create an account at https://www.themoviedb.org.
2. Settings → API → request an API key for personal, non-commercial use.
3. Copy the **API Read Access Token** (the long one, starting with `eyJ`). Not the short "API Key".

### g. Vercel environment variables

In the Vercel project: Settings → Environment Variables.

| Variable | Value | Environments |
|---|---|---|
| `AUTH_SECRET` | A new secret from `npx auth secret` (not your local one) | Production, Preview |
| `AUTH_GOOGLE_ID` | Client ID from step d | Production, Preview |
| `AUTH_GOOGLE_SECRET` | Client secret from step d | Production, Preview |
| `TMDB_READ_ACCESS_TOKEN` | Read Access Token from step f | Production, Preview |
| `INITIAL_ADMIN_EMAILS` | Your own Breeze email. Comma-separated; these people become admin. | Production, Preview |
| `DATABASE_URL` | Set by the Neon integration (step c): the pooled (`-pooler`) string | Production; also Preview without preview branches. Never Development |
| `DATABASE_URL_UNPOOLED` | Set by the Neon integration: the direct string, used for migrations | As `DATABASE_URL` |
| `MIGRATE_PREVIEWS` | `1` only if Neon gives each preview its own database branch (step c) | Preview |
| `PRODUCTION_DATABASE_HOST` | Optional: the production database's host, so nothing but a production deploy migrates it (step c) | Preview |

Never set `AUTH_DEV_LOGIN` or `EXTERNAL_FAKE` in Vercel. Production builds ignore them anyway, previews included.

**Sign-in on PR previews.** Google doesn't accept wildcard redirect URIs, so a preview URL can't be registered. Auth.js can send the Google callback through production instead (its redirect proxy). To use it, add:

| Variable | Value | Environments |
|---|---|---|
| `AUTH_REDIRECT_PROXY_URL` | `https://<prod-domain>/api/auth` | Production **and** Preview |

Both environments must have the same `AUTH_SECRET`, because production decrypts the state the preview created. If you skip this, previews work except that you can't sign in on them, which is fine too.

### h. First deploy and first sign-in

1. Redeploy: Deployments → the latest deployment → Redeploy. The build log shows "Migrations applied". The migrations also create the Breeze community (domain `breeze.social`).
2. Open `https://<prod-domain>` and sign in with your @breeze.social Google account. You join Breeze automatically, as admin if your email is in `INITIAL_ADMIN_EMAILS`.

Anyone who lands on "No access yet" is checked again each time they open that page, so once they qualify (for example after a new community is added) a reload lets them in, without signing out.

### i. Protect `main` on GitHub

Do this after the first push, and after CI has run once, so the "check" status shows up in the list.

1. Repository Settings → Rules → Rulesets → New branch ruleset (or Settings → Branches → Add branch protection rule). Target: `main`.
2. Turn on:
   - Require a pull request before merging, with 1 required approval.
   - Require status checks to pass: add `check` (the CI job in `.github/workflows/ci.yml`), and require branches to be up to date before merging.
   - Block force pushes.
3. GitHub doesn't let you approve your own PR. While you're the only one with write access, either get a second person to approve, or allow yourself to bypass the rules (add yourself or the Repository admin role to the ruleset's bypass list).

### j. Day to day

1. Open a PR. CI runs `npm run check`, and Vercel builds a preview with a link in the PR.
2. Get it approved and merge.
3. Vercel deploys `main` to production: first the migrations, then `next build`. If a migration fails, the deploy fails and the previous version stays live. But if the migrations succeed and the build then fails, the previous version stays live **on the new schema**. So every migration must work with the code of the deploy before it (see [Changing the database schema](#changing-the-database-schema)).

## Data and privacy

What we store and how to get it deleted is on the [/privacy](src/app/privacy/page.tsx) page. Movie and series data come from TMDB. Its API terms require the attribution in the footer ("This product uses the TMDB API but is not endorsed or certified by TMDB"); keep it.
