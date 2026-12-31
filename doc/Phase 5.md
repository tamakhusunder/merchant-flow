# Phase 5 — testing and cleanup (step-by-step)

Goal: make the quality bar demonstrable. One fast unit suite covers the pure rules (transition map, ownership/contact-visibility policy, risk idempotency/retry logic, audit metadata, redaction), one Supertest suite covers the real HTTP + Postgres + Redis paths from login through risk result and audit, and the explicit bypass attempts are proven by tests. `npm run build`, `npm run lint`, `npm test` and `npm run test:e2e` must pass on a clean test database. Resolve or document the test-runner baseline once, consistently.

Baseline verified in the repo today:

- `.nvmrc` contains `26.15.1`; the active shell is Node `v26.15.1`. `README.md` still says Node `26.14.0` and records the earlier Node 22 + Nest 12 ESM failure. Align the version text before submission.
- `package.json` already runs Jest through `node --experimental-vm-modules` and uses `jest@30` with `ts-jest@29.4.15`; there is no baseline failure left to fix if `npm test` and `npm run test:e2e` actually execute here.
- `test/jest-e2e.json` has no `moduleNameMapper`; no path aliases are currently used. If an alias is introduced later, copy the mapping from `jest.config.ts` or keep e2e relative imports.
- Existing unit specs are limited to `src/app.controller.spec.ts`, `src/applications/applications.repository.spec.ts`, `src/authorization/application-policy.spec.ts`, `src/common/interceptors/transform-response.interceptor.spec.ts` and `src/common/security/password.spec.ts`.
- Existing e2e coverage is only `test/app.e2e-spec.ts` (boots `AppModule`, checks `GET /`). It does not apply the global `ValidationPipe` or `AllExceptionsFilter` from `src/main.ts`.
- Planned specs from Phases 1–4 are not in the tree yet: application transitions, auth service/JWT strategy, risk provider/processor/repository, audit metadata/service, redaction, exception filter and response mapper; full auth/application/risk/audit/security e2e suites are also missing.
- `test/app.e2e-spec.ts` creates a new Nest app per test and closes it in `afterEach`; there is no shared test DB/Redis setup, seed helper or cleanup helper yet.
- Local infra is Postgres + Redis via `docker-compose.yml`. The development `.env` points at `merchant_flow`; e2e must not reuse that database for cleanup.

Prerequisite: Phases 1–4 are implemented and their own tests are green enough to boot the app. Phase 5 does not add features; it completes missing tests, consolidates the harness, fixes test-only leaks/flakes and proves the security rules end to end.

Non-goals for this phase: new product endpoints, real KYB provider tests, load/performance testing, frontend tests, encryption implementation (still a Phase 4 documented shortcut), and the README/architecture polish owned by Phase 6 unless a stale test note must be corrected now.

## Decisions to confirm before coding

1. **Test runtime** — keep Node 26.x + `--experimental-vm-modules` + Jest 30/ts-jest 29 as already documented in README, or switch explicitly to Node 24/Node 22 + ESM Jest. Recommend keeping Node 26 because it is already configured and working; update README to `26.15.1` (or the exact chosen version), `.nvmrc` and any CI in one change. Do not leave "Node 22 baseline fails" as an unresolved excuse.
2. **Test database/Redis isolation** — recommend a dedicated `merchant_flow_test` Postgres database and a dedicated Redis instance/db/prefix for e2e, configured through `.env.test` (gitignored) or test env vars. Add a hard guard that refuses destructive cleanup unless `DB_NAME` ends with `_test` or `NODE_ENV === 'test'`. Never point tests at dev/prod data or flush a shared Redis database.
3. **Migration and seed strategy for tests** — recommend running real TypeORM migrations once against the test DB (no `synchronize`), then seeding deterministic test users with dummy passwords/hashes through a test helper. Reuse migration/seed logic rather than hand-creating tables; keep test-only credentials fake and never in git.
4. **Worker ownership in e2e** — decide whether `risk-review.e2e-spec.ts` uses the real in-process BullMQ worker (with short backoff override) or invokes the processor directly for deterministic retry cases. Recommend the real worker for enqueue/result/replay and processor-level or test-provider override for retry/exhaustion; always drain the queue and close the app/Redis cleanly. Do not use arbitrary `sleep`; poll with a bounded timeout helper.
5. **Bypass suite placement** — keep the explicit object-level bypass block in `test/applications.e2e-spec.ts` (Phase 2/4 handoff) and add forged/malformed JWT cases to `test/auth.e2e-spec.ts`; or create one `test/security.e2e-spec.ts`. Pick one home per assertion to avoid duplicated suites.

## Unit test completion matrix

Keep pure rules unit-tested beside the code; no Nest app, DB or Redis needed. Verify each spec below exists and covers the listed cases:

| Spec | Required coverage |
| --- | --- |
| `src/applications/application-status.transitions.spec.ts` (missing) | Every allowed pair passes; every other pair throws 409; `APPROVED`/`REJECTED` are terminal; `NEEDS_INFO ↔ DRAFT/SUBMITTED` loop works; `assertEditable` allows only `DRAFT`/`NEEDS_INFO`; submit increments version exactly once in the service/repo test. |
| `src/authorization/application-policy.spec.ts` (exists) | Full role/action matrix including null `createdById`/`assignedReviewerId`; "assigned only" applies to ADMIN too; `canViewUnmaskedContact` matrix for ADMIN/SALES owner/other/REVIEWER assigned/unassigned (Phase 4 decision). |
| `src/applications/applications.repository.spec.ts` (exists) | Lock uses bare `pessimistic_write`, relations reload, callback receives manager (Phase 3/4), create transaction rolls back on audit callback throw, mutation throw prevents save/audit. |
| Auth specs (check for `auth.service.spec.ts`, `jwt.strategy.spec.ts`; currently missing) | Login valid/no `passwordHash` in result; wrong password, unknown user and inactive user all return the same 401; malformed payload; missing/inactive user; stale/tampered role mismatch rejected. |
| `src/risk/providers/stub-risk.provider.spec.ts` | Same application id gives same outcome; both `PASSED`/`FLAGGED` reachable; result has only `outcome`; no PII. |
| `src/risk/risk-review.processor.spec.ts` (idempotency guard) | Success calls `completePending` once; `completePending` returning `false` produces no audit/state change; non-final failure rethrows without `failPending`; final attempt (`attemptsMade + 1 >= opts.attempts`) writes `FAILED` + sanitized error, no audit, and rethrows; malformed payload does no DB/provider work. |
| `src/risk/risk-review.repository.spec.ts` | Conditional `PENDING` update; one `RISK_RESULT` audit only when one row changes; replay writes no audit; update + audit share one transaction manager; audit failure rolls back update; `failPending` writes no audit. |
| `src/audit/audit-metadata.spec.ts` / `audit.service.spec.ts` | Exact metadata keys per action; forbidden/extra keys (`contactEmail`, `decisionReason`, `password`, `token`, `businessName`, etc.) rejected; actor null for system risk rows; append requires transaction manager; no update/delete method. |
| `src/common/serialization/redact.spec.ts` | `jane.doe@example.com → j***@example.com`; short local part; malformed/empty fallback; never returns raw local part; no throw. |
| `src/common/filters/all-exceptions.filter.spec.ts` | Unknown error logs only method/path/status/error class (no raw message/body/token/email); response stays `{ statusCode, message, errorCode }` with generic 500. |
| `src/applications/mappers/application-response.mapper.spec.ts` | Masked option changes only `contactEmail`; unmasked option returns raw; other fields unchanged. |
| `src/common/security/password.spec.ts`, `transform-response.interceptor.spec.ts`, `app.controller.spec.ts` (exist) | Keep passing; add malformed-hash/undefined edge cases only if missing. |

Rules for unit tests: prefer pure functions and small fakes over full Nest `TestingModule`; no real timers/backoff waits; mock `EntityManager`/`DataSource` consistently; clear mocks between tests; assert exact error status/error code and that no audit row is written on failure paths.

## E2E harness and test data safety

Create a shared setup/helper layer (for example `test/setup-env.ts`, `test/helpers/e2e-app.ts`, `test/helpers/auth.ts`, `test/helpers/db.ts`) and keep it small:

1. **Test environment loading**:
   - Add `.env.test` (gitignored) or document env vars with `NODE_ENV=test`, `DB_NAME=merchant_flow_test`, test `REDIS_*`, `JWT_SECRET` (32+ chars, test-only), and dummy `SEED_*` passwords. Ensure `test/setup-env.ts` runs before `AppModule`/`ConfigModule` imports (Jest `setupFiles` in `test/jest-e2e.json`) and refuses to continue when `DB_NAME` does not end with `_test` or `NODE_ENV !== 'test'`.
   - Keep `test/jest-e2e.json` without `moduleNameMapper` while no path aliases exist; update it in the same change if aliases are introduced.
2. **Database lifecycle**:
   - Create `merchant_flow_test` once (for example via `docker compose exec postgres createdb -U "$DB_USER" merchant_flow_test`) and run migrations against it with the test env (`DB_NAME=merchant_flow_test npm run migration:run` or a test bootstrap that calls `AppDataSource.runMigrations()`).
   - Do not use `synchronize`. Every e2e spec assumes migrations ran; a clean-database run must rebuild schema from migrations.
   - Seed the test users needed by specs (SALES A/B, REVIEWER A/B, ADMIN; optionally second admin/sales/reviewer from `seed:2`) with hashed dummy passwords and known email/id lookup. Never reuse dev demo passwords from `.env`.
3. **App bootstrap parity**:
   - Add a `createTestApp()` helper that builds `Test.createTestingModule({ imports: [AppModule] })`, creates the Nest app, and applies the same global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`) and `AllExceptionsFilter` as `src/main.ts`. Keep `TransformResponseInterceptor` through `APP_INTERCEPTOR` in `AppModule`; confirm `/` returns `{ data: 'Hello World!' }` and invalid bodies use the standard error shape in tests.
   - Allow test overrides for `RISK_PROVIDER` and queue job options (short backoff) through `overrideProvider(...)`; do not branch production code on `NODE_ENV` just for tests beyond reading injected config.
   - Close the app, DataSource/HTTP server and any queue/Redis handles in `afterAll`; avoid Jest open-handle warnings. Prefer one app per spec file with DB/queue cleanup per test over creating an app per test.
4. **Cleanup and fixtures**:
   - `beforeEach` cleanup helper deletes in FK-safe order `audit_logs → risk_reviews → merchant_applications` (audit FK is `RESTRICT`), leaves users intact, and drains/obliterates only the test `risk-review` queue/jobs. Guard this helper with the test-DB assertion above.
   - Provide helpers: `login(email, password) → bearer token`, `createApplication(token, overrides)`, `submitApplication(...)`, `assign(...)`, `decide(...)`, `waitForRiskReview(applicationId, version, status, timeoutMs)` polling DB/queue every ~50 ms with a bounded timeout and clear failure message. No unbounded sleeps or arbitrary fixed delays.
   - Use unique per-test emails/business names (for example an incrementing suffix or `crypto.randomUUID()` local part) and clean fixtures between tests. Do not insert real personal data or secrets.
5. **Auth e2e (`test/auth.e2e-spec.ts`)**:
   - Login succeeds for ADMIN, REVIEWER and SALES; response has token and no `passwordHash`; wrong password, unknown email and inactive user return the same 401 shape; missing/malformed/expired token on a protected route returns 401; `GET /auth/me` returns the current actor without secrets.
   - Forged role cases: token signed with a wrong secret → 401; tampered payload signature → 401; token signed with the test secret but `{ sub: SALES.id, role: 'ADMIN' }` → 401 because the strategy checks DB role; token for inactive user → 401. Capture logs for failed logins and assert no password/JWT/body appears.
6. **Application/lifecycle e2e (`test/applications.e2e-spec.ts`)**:
   - Keep the Phase 2 coverage: create/read/update/list/submit/assign/decide; every illegal transition 409; only `DRAFT`/`NEEDS_INFO` editable; reject/needs-info reason required (400); pagination/filter totals scoped; validation/whitelist 400s; terminal states 409.
   - Include Phase 4 assertions: every successful create/assign/decision writes exactly one audit row with the allowed metadata keys/actor and no PII; failed/forbidden/duplicate requests write none; list responses mask `contactEmail` for all roles; detail visibility follows policy; mutation responses for authorized actors are full.
   - Keep cleanup compatible with related child rows.
7. **Risk/audit e2e (`test/risk-review.e2e-spec.ts`, `test/audit.e2e-spec.ts`)**:
   - Submit creates one `PENDING` row and deterministic job id; worker completes with deterministic outcome and one `RISK_RESULT` audit (`actor_id = null`, metadata `{ submissionVersion, outcome }`); replay/re-enqueue creates no duplicate review or audit.
   - Retry-then-succeed and exhausted-failure paths use a test provider override and short backoff; exhausted failure ends `FAILED` with sanitized `error_message` and no audit; resubmission creates a new version row/history; no review/audit on non-submit or rejected requests.
   - Audit atomicity test (override `AuditService.append` to throw) proves the application/assignment/decision rolls back; audit rows are never updated/deleted and no audit HTTP routes exist; log-spy tests prove no passwords, tokens, raw email, `passwordHash` or `decisionReason` leak in logs/responses.
8. **Explicit bypass proof matrix** (name these assertions clearly; keep them in the chosen suite):
   - SALES A reading SALES B's application by id → 403 (not 404, no data).
   - SALES A updating SALES B's application by id → 403 and row unchanged.
   - SALES A reading/updating a valid random UUID → 403 (no existence leak).
   - SALES A list returns only own rows, even with `status`/pagination filters; total is scoped; cannot assign or decide (403).
   - Non-assigned REVIEWER B deciding on REVIEWER A's application → 403; valid random UUID → 403; ADMIN not assigned also 403 (strict policy); SALES decide → 403.
   - REVIEWER cannot create/update/assign (403); only ADMIN can assign; forged-role JWT from auth suite cannot bypass any of the above.
   - Whitelist/body injection attempts: `createdById`, `assignedReviewerId`, `assignedReviewer`, `decision`, `submissionVersion` in create/update bodies are rejected by validation (400); list query cannot expand scope via owner/reviewer fields; unknown route/verb is 404/405, no audit route exists.
   - Cross-check response bodies/logs for the target email/token on every bypass attempt.

## Cleanup and final verification

1. Search for focused/skipped tests and debug leftovers: `rg -n "\.only|\.skip|fdescribe|fit\(|console\.(log|debug)|setTimeout|TODO|FIXME" src test`. Remove `.only`/`.skip`, temporary logs, dead fixtures, duplicate tests and arbitrary sleeps; keep seed `console.log` only in the seed script.
2. Check for accidental secret/test-fixture leakage: no committed `.env.test`/`.env`, no real emails/credentials, no hardcoded dev database name in destructive cleanup, no production module importing test helpers.
3. Run the full gate in this order on a clean test database and clean Redis test queue:
   - `npm run build`
   - `npm run lint`
   - `npm test`
   - `npm run test:e2e` (twice in a row to catch leaked rows/jobs/open handles)
   - optional `npm run test:cov` to review core-module coverage (no arbitrary 100% target; focus on transition map, policy, risk idempotency/retry, audit metadata, redaction and filter logging)
4. Confirm the chosen runtime doc matches reality: update `README.md`'s Node version to the installed `.nvmrc` version if needed, keep the explanation of `--experimental-vm-modules` and ts-jest v29/Jest 30, and record any known baseline failure only if it cannot be fixed, with the exact command/output and the chosen fix/workaround.
5. Run the e2e suite against a freshly recreated `merchant_flow_test` DB (drop/recreate, then migrations + seed helper) to prove there is no hidden dependency on existing tables/rows. Do not use `synchronize` or manual SQL to patch schema.
6. If a real flake appears, replace time-based waits with the bounded polling helper, make the test own its queue/job ids or isolate seed data; do not retry the whole suite to hide it.

## Phase 5 exit checklist

- [ ] `npm run build`, `npm run lint`, `npm test`, `npm run test:e2e` pass on the documented Node runtime; e2e passes twice and after a fresh test-database migration.
- [ ] Unit matrix specs exist and pass: transition map, ownership/contact-visibility policy, auth service/JWT strategy, risk provider, processor idempotency/retry/final failure, risk repository conditional update/audit atomicity, audit metadata/service, redaction, exception filter, response mapper, repository manager/rollback.
- [ ] `test/auth.e2e-spec.ts`, `test/applications.e2e-spec.ts`, `test/risk-review.e2e-spec.ts`, `test/audit.e2e-spec.ts` (plus existing smoke) cover login/errors, lifecycle, risk retry/replay, audit/masking and the explicit bypass matrix.
- [ ] Explicit bypass proofs pass: SALES cross-user read/update 403, random-UUID 403 behavior, scoped list, non-assigned reviewer/admin decide 403, forged-role JWT 401, whitelist injection 400s.
- [ ] E2E uses only the dedicated test DB/Redis namespace; destructive cleanup has a `_test` guard; no production/dev data or shared Redis DB is touched; users seeded with dummy hashes; cleanup order is `audit_logs → risk_reviews → merchant_applications`.
- [ ] No `.only`/`.skip`, temporary logs, arbitrary sleeps or open-handle warnings; app/DB/Redis/queue handles close cleanly.
- [ ] README and `.nvmrc` agree on the Node version and test runner; test commands, test env setup, migration/seed steps and known limitations are documented.
- [ ] No secrets, real PII, committed `.env*` values or accidental debug dumps exist in tests/logs/docs.
- [ ] Risk tests prove one `COMPLETED` review and one `RISK_RESULT` audit per version, no duplicate on replay, and `FAILED` with no audit after exhausted retries.

## Phase 6 handoff

- Phase 6 owns final README architecture/trade-off polish and submission steps. Keep the exact passing test commands and Node version decision from Phase 5 in README.
- Do not weaken authorization, audit appending, masking or idempotency assertions to make tests pass; fix the root cause in the shared code or make the test deterministic.
- Record remaining shortcuts honestly (stub KYB, plaintext PII at rest, no transactional outbox, no audit read endpoint) rather than implying the tests cover production concerns they do not.

## Risks and shortcuts

- **Destructive test cleanup** — a mis-pointed `DB_NAME` or shared Redis can delete dev data/queue state. The `_test` guard and dedicated test Redis namespace are not optional.
- **Real Redis worker races** — in-process BullMQ workers can process jobs during assertions. Tests must poll to terminal states or override the provider/processor deliberately; never rely on timing guesses.
- **Backoff slows tests** — production retry defaults (3 attempts, ~5s exponential) make e2e slow; override queue job options in test modules, not in production code.
- **Test-only credentials** — dummy seed passwords must be obviously fake and supplied by test env; never commit `.env.test` with real values.
- **Coverage is not completeness** — a green suite does not prove production reliability; keep the documented shortcuts visible and do not delete bypass tests to speed up runs.
- **Runtime drift** — README still mentions Node 26.14.0 while `.nvmrc` is 26.15.1; align docs and CI or reviewers will run a different runtime than the suite was verified on.
- **Time** — about 1–1.5 hours if Phase 1–4 specs are mostly present; if test helpers, missing specs and e2e suites all need building, this phase is the longest cleanup step.
