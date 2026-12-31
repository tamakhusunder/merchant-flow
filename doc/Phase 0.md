# Phase 0 — foundation and wiring (step-by-step)

Goal: a bootable Nest app with PostgreSQL, Redis, Swagger, validation and one error shape, plus a test runner that actually runs. No domain code yet.
Baseline: `src/app.module.ts` imports nothing; `src/main.ts` reads `process.env.PORT` directly; no `ConfigModule` loads `.env`.

## Files touched

- Modify: `src/app.module.ts`, `src/main.ts`, `.env.example`, `package.json`, `README.md` (brief setup notes), `.nvmrc` only if the test fix requires it.
- Add: `docker-compose.yml`, `src/database/data-source.ts`, `src/common/filters/all-exceptions.filter.ts`, `src/config/` only if config gets split out (it does not need to).
- Migrations land in `src/database/migrations/` once generation works.

## Step 1 — Verify the baseline before changing anything

1. `git status --short` — confirm the working tree state (`AGENTS.md`, `doc/` are currently untracked).
2. `npm run build` — should pass.
3. `npm test` and `npm run test:e2e` — expect the known failure: `Must use import to load ES Module: .../@nestjs/testing/index.js` on pinned Node 22 with Nest 12 + ts-jest. Record the exact output; do not attribute it to your changes later.
4. `npm run lint` — baseline check (oxlint --type-aware, not ESLint).

## Step 2 — Local infrastructure and env

1. Keep the existing keys in `.env.example` (`PORT`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `REDIS_HOST`, `REDIS_PORT`, `JWT_SECRET`, `JWT_EXPIRES_IN`); no rename needed. Replace `TOPSECRET` with an obvious placeholder such as `replace-me` and confirm `.gitignore` contains `.env`.
2. Add `docker-compose.yml` with two services:
   - `postgres`: image `postgres:16-alpine`, `POSTGRES_USER/PASSWORD/DB` from `${DB_USER:-merchant}` etc., port `5432:5432`, named volume for `/var/lib/postgresql/data`, healthcheck via `pg_isready`.
   - `redis`: image `redis:7-alpine`, port `6379:6379`, healthcheck via `redis-cli ping`.
3. Copy `.env.example` to `.env` locally (never commit it), then `docker compose up -d` and verify both healthchecks are green.

`shortcut:` dummy local credentials in compose and `.env.example`; move shared/deployed secrets to a secret manager before any real environment.

## Step 3 — Load configuration

1. In `src/app.module.ts`, add `ConfigModule.forRoot({ isGlobal: true })` to `imports`, keeping `AppController`/`AppService` untouched.
2. Confirm `src/main.ts` still binds `process.env.PORT ?? 3000`; with `.env` loaded, `PORT=4000` should now take effect. Test with `PORT=4000 npm run start:dev` and check the listening port.

## Step 4 — PostgreSQL and migrations

1. Add `src/database/data-source.ts` exporting a `DataSource` configured from `ConfigService`/`process.env`: `type: 'postgres'`, host/port/user/password/database from the `DB_*` vars, `entities: [__dirname + '/../**/*.entity{.ts,.js}']`, `migrations: [__dirname + '/migrations/*{.ts,.js}']`.
2. Add `TypeOrmModule.forRootAsync({ imports: [ConfigModule], inject: [ConfigService], useFactory: ... })` to `AppModule`, using the same values. Start with `autoLoadEntities: true` and `synchronize: false`.
3. Add npm scripts for the CLI, e.g. `"typeorm": "typeorm-ts-node-commonjs"`, `"migration:generate": "npm run typeorm -- migration:generate -d src/database/data-source.ts"`, `"migration:run": "npm run typeorm -- migration:run -d src/database/data-source.ts"`.
4. Generate and run an initial migration (it can be empty for now) so `migrations/` and the `migrations` table exist. `shortcut:` if the TS CLI breaks under `nodenext`, run the CLI against the compiled `dist/database/data-source.js` after `npm run build`; upgrade by pinning a CLI invocation that works in CI and documenting it.
5. Verify: `npm run migration:run` twice — second run reports no pending migrations; the app boots with the DB up.

## Step 5 — Redis/BullMQ root connection

1. Import `BullModule.forRoot({ connection: { host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT) } })` in `AppModule`. No queues or processors yet — those belong to Phase 3.
2. Verify app startup with Redis stopped -> fail fast (expected), then with Redis up -> clean start.

## Step 6 — Cross-cutting HTTP setup in `src/main.ts`

1. `app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))`. `class-validator`/`class-transformer` are already installed; no new dependency.
2. Add `src/common/filters/all-exceptions.filter.ts` implementing `ExceptionFilter<unknown>`: map `HttpException` to its status/message, everything else to 500, and respond with `{ statusCode, message, errorCode }`. Avoid logging request bodies (tokens/passwords land there). Register with `app.useGlobalFilters(new AllExceptionsFilter())`.
3. Swagger: `DocumentBuilder` with title `Merchant Flow`, `.addBearerAuth()`, then `SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config))`.
4. Verify: `GET /` still returns `Hello World!`, `/docs` renders, and a deliberately invalid request (once DTOs exist) is rejected with the standard error body.

## Step 7 — Fix the test-runner baseline now

1. Re-run `npm test` and `npm run test:e2e`. If the ESM error persists, prefer running tests on Node 24.9+ locally (`nvm install 24`, `nvm use 24`) and record the decision in README; update `.nvmrc` only if you commit to that runtime for the whole project.
2. Alternative if staying on Node 22: switch Jest to ESM (`ts-jest` ESM preset + `extensionsToTreatAsEsm`) in both `jest.config.ts` and `test/jest-e2e.json`. This is the larger option; pick one and write the choice down.
3. `shortcut:` local Node 24 for tests while `.nvmrc` stays at 22; upgrade by aligning `.nvmrc` and CI to the same version so reviewers get the same result.
4. `test/jest-e2e.json` has no `moduleNameMapper` (unit config derives it from tsconfig paths). If you introduce a path alias later, copy the mapping into the e2e config in the same change.

## Step 8 — Phase 0 exit checklist

- [ ] `npm run build`, `npm run lint` clean.
- [ ] `npm test` executes at least the existing `src/app.controller.spec.ts`.
- [ ] `npm run test:e2e` executes `test/app.e2e-spec.ts`.
- [ ] `docker compose up -d` gives healthy postgres + redis; `npm run migration:run` is idempotent.
- [ ] App binds the `PORT` from `.env`; `/docs` loads; no `.env` or secrets tracked by git.
- [ ] README records the chosen test runtime fix and how to run local infra.

Skipped: domain entities, auth, queues, business rules and any actual code changes — this is the implementation checklist only. Risk: the Node 22/ts-jest failure and the TypeORM CLI under `nodenext` are the two steps most likely to need a decision; doing them here keeps later phases unblocked.
