# AGENTS.md

## Setup & commands

- Node 22 (`.nvmrc`), npm with `package-lock.json`. `.env` is gitignored; only `.env.example` is committed.
- `npm run build` (`nest build`, using `tsconfig.build.json`) is the only typecheck — there is no `typecheck` script.
- `npm run lint` is **oxlint --type-aware**, not ESLint: `no-floating-promises` is an error, `no-explicit-any` is off. `npm run format` only touches `src/**/*.ts` and `test/**/*.ts`.
- Single test: `npm test -- src/app.controller.spec.ts`, or `npm test -- -t "<name>"`. E2E: `npm run test:e2e` (separate `test/jest-e2e.json`); root `jest.config.ts` matches only `*.spec.ts`, so e2e specs never run under `npm test`.
- Pre-commit hook runs `npx lint-staged` → prettier --write + oxlint --fix on staged `*.ts`/`*.tsx`.

## Structure & gotchas

- Single app, no monorepo: `src/main.ts` → `AppModule` → `GET /` returning "Hello World!". `AppModule` currently imports nothing.
- BullMQ/Redis, TypeORM/pg, JWT/Passport and Swagger deps are installed but **not wired up**; don't assume queues, DB, or auth exist yet.
- Nothing loads `.env` (no `ConfigModule`/dotenv): verified that `PORT=4000` in `.env` is ignored and `nest start` binds 3000. Export env vars in the shell or add `ConfigModule`. The README's `.env` claim is generic Nest boilerplate.
- Unit Jest config derives `moduleNameMapper` from tsconfig `paths`; `test/jest-e2e.json` does not, so a new path alias will resolve in unit tests but break e2e imports.
- `tsconfig.json` uses `module`/`moduleResolution: nodenext`, `strict: true`, `strictPropertyInitialization: false` (Nest DI style); package.json has no `"type": "module"`, so emitted code is CommonJS.

## Database safety

- Never run commands that change database state or apply/revert migrations: `npm run migration:run`, `npm run migration:revert`, `npm run seed`, `npm run seed:2`, `npm run typeorm -- *`, `npx typeorm *`, `psql`, `docker compose exec postgres *`, or `docker exec * psql*`.
- You may create or edit migration files and inspect schema code. Do not execute them.
- When a task requires a database change or migration run, stop and give the user the exact command to run.

## Known baseline failure

- On pinned Node 22.22.1 with the current lockfile, both `npm test` and `npm run test:e2e` fail before any test runs: `Must use import to load ES Module: .../@nestjs/testing/index.js` (Nest 12 ESM packages + ts-jest). Jest itself suggests Node v24.9+. Verify this baseline before attributing a test failure to your changes.
