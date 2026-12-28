# Agent Instructions

## Stack

- Framework: Angular 22 (standalone components, signals, zoneless change detection).
- Unit tests: Angular `@angular/build:unit-test` builder with Vitest.
- Integration tests: Angular `@angular/build:unit-test` builder with Vitest (`*.integration.spec.ts`).
- E2E tests: Playwright.

## Local Commands

- `pnpm start` - Run the Angular dev server.
- `pnpm run build` - Build production assets.
- `pnpm test` - Run unit tests with coverage.
- `pnpm run test:watch` - Run unit tests in watch mode.
- `pnpm run test:e2e` - Run Playwright E2E tests.
- `pnpm run test:integration` - Run integration tests.
- `pnpm run lint` - Run lint and formatting checks without modifying files.
- `pnpm run lint:fix` - Auto-fix ESLint, stylelint, and formatting issues.
- `pnpm run typecheck` - Run TypeScript type check without emitting files.
- `pnpm run generate:env` - Regenerate `src/environments/runtime-env.generated.ts`.

## Coding Standards

- Prefer standalone components with `ChangeDetectionStrategy.OnPush`.
- Use signals APIs (`signal`, `computed`, `input`, `output`) for component state.
- Use dependency injection via `inject()`.
- Keep templates focused on rendering logic; move branching/data shaping into `.ts`.
- Keep logic in `.ts`, styles in `.scss`/`.css`, and markup in `.html`.
- Co-locate tests with implementation (`*.spec.ts`).

## Comment and Documentation Style

- Follow the Google TypeScript comments guidance.
- Keep comments sparse and high-signal.
- Delete comments that only restate code.
- Use sentence case and punctuation for inline comments.
- Prefer `@fileoverview` for true file-level docs.

## Workflow Notes

- Husky pre-commit runs `lint-staged`, `pnpm run typecheck`, and `pnpm test`.
- Commit messages must follow Conventional Commits (enforced by commitlint).
- If scripts/workflow change, update `README.md` and `CONTRIBUTING.md`.
- If test setup changes, keep both `pnpm start` and `pnpm test` working.
