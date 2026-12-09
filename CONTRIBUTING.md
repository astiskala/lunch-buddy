# Contributing to Lunch Buddy

Thanks for helping improve Lunch Buddy. Keep changes focused, tested, and easy to review.

## Prerequisites

- Node.js `^24.15.0`
- npm `10+`

## Quick Start

```bash
npm install
npm start
```

`npm start` regenerates runtime environment values automatically.

The npm install checks package engine requirements against the active Node version. Use `nvm use` before installing.

## Common Commands

- `npm start` - Dev server
- `npm run build` - Production build
- `npm test` - Unit tests (Vitest + coverage)
- `npm run test:watch` - Unit tests in watch mode
- `npm run test:e2e` - Playwright tests
- `npm run test:integration` - Integration tests
- `npm run lint` - CI-style lint/style/format checks
- `npm run lint:fix` - Auto-fix lint/style/format issues
- `npm run typecheck` - Check application, unit and integration tests, Playwright, and serverless API types
- `npm run generate:env` - Regenerate `src/environments/runtime-env.generated.ts`

CI checks every pull request to `main` with the full repository lint and formatting gate, TypeScript project checks, unit tests with coverage, integration tests, and a production build.

Unit coverage minimums are 81% statements, 77% branches, 84% functions, and 83% lines. Type checking includes dependency declarations. Indexing an array or map requires handling a missing entry. Angular template diagnostics fail the build.

## Pre-PR Checklist

Run this before opening a pull request:

```bash
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run test:e2e
npm run mcp:check
npm audit --omit=dev --audit-level=high
npm run build
```

For workflow changes, CI also runs `go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12` and `bash .github/tests/dependabot-merge.sh` (requires jq).

## Git Hooks and Commit Format

Husky runs these on pre-commit:

1. `npx lint-staged`
2. `npm run typecheck`
3. `npm test`

Commit messages must follow [Conventional Commits](https://www.conventionalcommits.org/).
Commitlint enforces:

- Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`
- Header max length: `100`

## Mock API Development

For local development without using a production account:

```bash
export NG_APP_LUNCHMONEY_API_BASE=/v2
export NG_APP_LUNCHMONEY_API_KEY=mock-api-key-12345
npm start
```

The dev server proxies `/v2` to `https://alpha.lunchmoney.dev`.
Any key with length `>= 11` works with the mock API flow. The login page
only offers OAuth, so the mock API is reached through this default key.

To test OAuth sign-in, run `npm start` without these variables and choose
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
including grouped and major updates, when they change only the npm manifests
or GitHub Actions workflows. The workflow checks CI and the applicable container,
dependency-review, and browser tests, then verifies the PR head at merge time.
It rechecks twice an hour for late status updates. PRs that need source changes
are reviewed and merged manually.

The workflow uses the repository token by default. To trigger downstream
push workflows after an automated merge, configure `DEPENDABOT_MERGE_TOKEN`
for a GitHub App or service account with the required merge permissions
(including workflow write access for Actions updates).
