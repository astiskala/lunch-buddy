# Contributing to Lunch Buddy

Thanks for helping improve Lunch Buddy. Keep changes focused, tested, and easy to review.

## Prerequisites

- Node.js `^26.13.0`
- pnpm `12.31.0` (pinned in `package.json`). Install with `npm install --global pnpm@12.31.0`.

## Quick Start

```bash
pnpm install
pnpm start
```

`pnpm start` regenerates runtime environment values automatically.

pnpm checks package engine requirements against the active Node version. Use `nvm use` before installing.

## Common Commands

- `pnpm start` - Dev server
- `pnpm run build` - Production build
- `pnpm test` - Unit tests (Vitest + coverage)
- `pnpm run test:watch` - Unit tests in watch mode
- `pnpm run test:e2e` - Playwright tests
- `pnpm run test:integration` - Integration tests
- `pnpm run lint` - CI-style lint/style/format checks
- `pnpm run lint:fix` - Auto-fix lint/style/format issues
- `pnpm run typecheck` - Check application, unit and integration tests, Playwright, and serverless API types
- `pnpm run generate:env` - Regenerate `src/environments/runtime-env.generated.ts`

CI checks every pull request to `main` with the full repository lint and formatting gate, TypeScript project checks, unit tests with coverage, integration tests, and a production build.

Unit coverage minimums are 81% statements, 77% branches, 84% functions, and 83% lines. Type checking includes dependency declarations. Indexing an array or map requires handling a missing entry. Angular template diagnostics fail the build.

## Pre-PR Checklist

Run this before opening a pull request:

```bash
pnpm run lint
pnpm run typecheck
pnpm test
pnpm run test:integration
pnpm run test:e2e
pnpm run mcp:check
pnpm audit --prod --audit-level=high
pnpm run build
```

For workflow changes, CI also runs `go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12` and `bash .github/tests/dependabot-merge.sh` (requires jq).

## Git Hooks and Commit Format

Husky runs these on pre-commit:

1. `pnpm exec lint-staged`
2. `pnpm run typecheck`
3. `pnpm test`

Commit messages must follow [Conventional Commits](https://www.conventionalcommits.org/).
Commitlint enforces:

- Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`
- Header max length: `100`

## Mock API Development

For local development without using a production account:

```bash
export NG_APP_LUNCHMONEY_API_BASE=/v2
export NG_APP_LUNCHMONEY_API_KEY=mock-api-key-12345
pnpm start
```

The dev server proxies `/v2` to `https://alpha.lunchmoney.dev`.
Any key with length `>= 11` works with the mock API flow. The login page
only offers OAuth, so the mock API is reached through this default key.

To test OAuth sign-in, run `pnpm start` without these variables and choose
"Sign in with Lunch Money". Any `http://localhost` port works as the redirect.
Until the client is approved, only its owner can authorize it.

## Reporting Issues

When filing an issue, include:

- Repro steps
- Expected vs actual behavior
- Environment details (OS, browser, Node version)
- Whether you used mock API or production API

## Getting Help

- Questions/discussions: [GitHub Discussions](https://github.com/astiskala/lunch-buddy/discussions)
- Bugs: [GitHub Issues](https://github.com/astiskala/lunch-buddy/issues)
- Security: [SECURITY.md](./SECURITY.md)

Dependabot PRs targeting `main` are eligible for automatic squash merge,
including grouped and major updates, when they change only the pnpm manifests
or GitHub Actions workflows. The workflow checks CI and the applicable container,
dependency-review, and browser tests, then verifies the PR head at merge time.
It rechecks twice an hour for late status updates. PRs that need source changes
are reviewed and merged manually.

The workflow uses the repository token by default. To trigger downstream
push workflows after an automated merge, configure `DEPENDABOT_MERGE_TOKEN`
for a GitHub App or service account with the required merge permissions
(including workflow write access for Actions updates).
