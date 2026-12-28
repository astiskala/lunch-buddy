# Lunch Buddy

Lunch Buddy is an Angular PWA for tracking Lunch Money budget progress across the month.

- Production app: https://lunch-buddy.app
- Help and suggestions: [#lunch-buddy @ Lunch Money Discord](https://discord.com/channels/842337014556262411/1470488793391038485)

## What It Does

- Shows expense and income category progress.
- Includes recurring expense projections and per-category activity.
- Supports category preferences (ordering, visibility, notification settings).
- Works offline with cached data and background sync support.

## Tech Stack

- Angular 22 (standalone components + signals + zoneless change detection)
- Vitest (via Angular unit-test builder)
- Playwright (E2E)
- Custom service worker for caching and background workflows

## Getting Started

### Prerequisites

- Node.js `^26.13.0` (pnpm enforces this range during installation)
- pnpm `12.31.0` (pinned in `package.json`). Install with `npm install --global pnpm@12.31.0`.

### Install and Run

```bash
pnpm install
pnpm start
```

Dev server: http://localhost:4200

## Runtime Environment Variables

These are optional and can be provided with `NG_APP_*` keys:

- `NG_APP_LUNCHMONEY_API_BASE` - Base URL for Lunch Money API (or `/v2` for mock API)
- `NG_APP_LUNCHMONEY_API_KEY` - Default API key for local/dev usage
- `NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID` - OAuth client ID (defaults to the Lunch Buddy public client)
- `NG_APP_LUNCHMONEY_OAUTH_ISSUER` - Issuer for OAuth discovery, authorization, tokens, and revocation (defaults to `https://api.lunchmoney.app`)
- `NG_APP_LUNCHMONEY_OAUTH_API_BASE` - v2 API base for requests with an OAuth access token (defaults to `https://api.lunchmoney.dev/v2`)

The issuer and OAuth API base can be overridden independently. Remove any
preview overrides when switching a deployment to production. Values are baked
into `src/environments/runtime-env.generated.ts` via `pnpm run generate:env`.

## Mock API Development

```bash
export NG_APP_LUNCHMONEY_API_BASE=/v2
export NG_APP_LUNCHMONEY_API_KEY=mock-api-key-12345
pnpm start
```

Notes:

- `/v2` is proxied to `https://alpha.lunchmoney.dev` during local dev.
- The mock API is reached through the default API key; the login page only
  offers OAuth sign-in.

## Diagnostics (Optional)

Diagnostics endpoints use Upstash Redis and optional admin retrieval tooling.

Required server env vars:

- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`
- `DIAGNOSTICS_ADMIN_TOKEN` (required to retrieve logs)

Optional for MCP setup tooling:

- `DIAGNOSTICS_WRITE_SECRET`

Fetch logs locally:

```bash
DIAGNOSTICS_ADMIN_TOKEN=your_secret node tools/fetch-logs.mjs <supportCode>
```

`tools/fetch-logs.mjs` uses `VERCEL_URL` if present, otherwise `http://localhost:3000`.

## Commands

- `pnpm start` - Start dev server
- `pnpm run build` - Build production assets
- `pnpm test` - Run unit tests with coverage
- `pnpm run test:watch` - Run unit tests in watch mode
- `pnpm run test:e2e` - Run Playwright tests
- `pnpm run test:integration` - Run integration tests
- `pnpm run lint` - Run lint/style/format checks
- `pnpm run lint:fix` - Auto-fix lint/style/format issues
- `pnpm run typecheck` - Check application, unit and integration tests, Playwright, and serverless API types
- `pnpm run mcp:check` - Smoke-test the diagnostics MCP server
- `pnpm run generate:env` - Regenerate runtime env module

## Sign-In and Credential Storage

Lunch Buddy signs in with Lunch Money OAuth as a public client: authorization
code with PKCE (`S256`), exchanged in the browser with no client secret. The
access and refresh tokens are stored in IndexedDB, where the service worker
can also refresh them for daily budget notifications. Refresh tokens rotate on
every use, so tabs and the service worker refresh only while holding a Web
Lock. Disconnecting revokes the grant.

Users who connected through the OAuth preview need to sign in again when they
first open the production build. The existing OAuth client registration works
with production.

Earlier versions signed in with an API key kept in `localStorage`. On first
load, the app moves that key to IndexedDB and then deletes the old copy, so
existing users stay signed in. If IndexedDB is unavailable, the key keeps
working from `localStorage`. Signing out and back in switches to OAuth.

The OAuth client accepts these redirect URIs:

- `https://lunch-buddy.app/auth/callback`
- `http://localhost:<any port>/auth/callback` for local development

Self-hosted copies on another domain must register their own public client
with their own redirect URI and set `NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID`.

Connections made with an API key before OAuth was introduced keep working
until the user disconnects. New connections can only use OAuth.

## Contributing

- See [CONTRIBUTING.md](./CONTRIBUTING.md) for workflow and checks.
- Report security issues through [SECURITY.md](./SECURITY.md), not public issues.

## Deployment

This project is configured for Vercel (`vercel.json`), but can be deployed as static assets on other hosts.

- Build output directory: `dist/lunch-buddy`
- Ensure SPA routing falls back to `index.html`

### Self-Hosting with a Container

Pre-built images are published to GitHub Container Registry:

```bash
docker run -p 3000:3000 ghcr.io/astiskala/lunch-buddy:latest
```

Dependabot updates are automatically merged after the applicable checks pass.
See [the contribution guide](./CONTRIBUTING.md) for eligibility and token setup.
