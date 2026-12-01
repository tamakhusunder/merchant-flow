# Merchant Flow — phase-wise development plan

Scope: `doc/Senior Backend Assignment 1.md` core requirements (sections 1–4). Target 6–8 hours.
Baseline: bare Nest app (`GET /`), deps installed but nothing wired; no DB, Redis, auth or env loading. No implementation is included here — this document is the roadmap only.

## Phase 0 — Foundation and wiring (~45 min)

Goal: make the app bootable with infrastructure before writing domain code.

- Wire `ConfigModule` (nothing currently reads `.env`; `PORT=4000` in `.env` is ignored). Env vars: `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `PORT`. Keep `.env` gitignored, expand `.env.example` with dummy values only.
- Wire TypeORM + PostgreSQL and a first migration; Redis + BullMQ; Swagger at `/docs` with bearer-token auth configured; global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`) and one exception filter returning `{ statusCode, message, errorCode }`.
- `docker-compose.yml` for postgres + redis with no hardcoded passwords beyond local dummy values; migration commands via `typeorm migration:generate` / `migration:run` (or app-run migrations at boot — pick one and document it).
- Check the known Jest baseline failure (Nest 12 ESM + ts-jest on pinned Node 22) now; decide Node 24 or Jest ESM config, and record the decision. Note e2e config lacks the unit-test `moduleNameMapper`.
- Confirm `npm run build` and `npm run lint` are clean before adding domain code.

Exit: app starts with DB/Redis connected, `/docs` renders, migrations run, no secrets in git, test runner can execute a test.

## Phase 1 — Authentication and authorization (~1 h)

Goal: token issuance plus role and object-level policy enforcement.

- Seed three demo users (ADMIN / REVIEWER / SALES) via migration or seed script; hashed passwords only, invented names, no real PII. `shortcut:` static demo credentials with a fixed reviewer assignment; replace with an identity provider and real user records when onboarding real staff.
- `POST /auth/login` with validated email/password returns a signed JWT carrying `sub` and `role`. `passport-jwt` strategy + `JwtAuthGuard` on all protected routes; `@Roles(...)` with a `RolesGuard` for coarse checks.
- Policy matrix to enforce in one shared place, not per-controller:
  - ADMIN: full operational access.
  - REVIEWER: read all applications; decide only those assigned to them.
  - SALES: create, read and update only applications where `createdById === req.user.sub`; cannot approve.
- Return 403 for a forbidden object regardless of whether the id exists (avoids leaking existence through 404 vs 403).

Exit: integration test proves a SALES user gets 403 reading and updating another user's application by ID, and a non-assigned REVIEWER cannot decide.

## Phase 2 — Application lifecycle (~1.5–2 h)

Goal: entity, migration and state machine for the core domain.

- `MerchantApplication` entity + migration: `businessName`, `registrationNumber`, `contactEmail`, `country`, `status`, `decision`, `decisionReason`, `submissionVersion`, `createdById`, `assignedReviewerId`, `createdAt`, `updatedAt`. Risk outcomes live in `risk_reviews` (Phase 3).
- Status values: `DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED | REJECTED`, with `NEEDS_INFO` reachable from review and back to `DRAFT`/`SUBMITTED` after edits. Decision: `APPROVED | REJECTED | NEEDS_INFO`. Risk review lifecycle: `PENDING | COMPLETED | FAILED`, outcome `PASSED | FLAGGED` in `result`. Editable only in `DRAFT` and `NEEDS_INFO`.
- Endpoints: `POST /applications`, `GET /applications/:id`, `PATCH /applications/:id`, `GET /applications?status=&page=&limit=` returning `{ items, total, page, limit }`, `POST /applications/:id/assign` (ADMIN), `POST /applications/:id/decision` (assigned REVIEWER: approve / reject / request-info).
- Keep allowed transitions in one pure function in the service (a map of `from → allowed[]`); controllers call it and reject anything else with 409. No state-machine dependency.
- `GET /applications/:id` applies the Phase 1 policy; list results are scoped to owned records for SALES and filtered by status before pagination.

Exit: unit tests for the transition rules; API tests for create/update/read/list/assign/decide and every forbidden transition.

## Phase 3 — Asynchronous risk review (~1.5 h)

Goal: submit → queue → simulated provider → persisted result, safely retried.

- Enqueue a BullMQ job on submit: queue `risk-review`, deterministic `jobId = risk-${applicationId}-${submissionVersion}` so duplicates and older submissions cannot collide. Set `attempts: 3` with exponential backoff (~5 s base) and `removeOnComplete`/`removeOnFail` retention.
- Worker calls a stubbed KYB/risk provider: deterministic outcome derived from the application id so tests are repeatable. `shortcut:` no real third-party call or signature verification; swap the stub for an HTTP client with timeouts when a provider contract exists.
- Worker writes the `risk_reviews` row for `(application_id, submission_version)` only while its status is `PENDING` — the unique key plus this guard make replay a no-op. On transient failure throw so BullMQ retries; after retries are exhausted persist `FAILED` + `error_message`, otherwise persist `result` + `COMPLETED`.
- Write a `RISK_RESULT` audit entry on completion; keep the processor in its own module so tests can drive it without a live external service.

Exit: integration/e2e test covering enqueue, worker result, retry and a replayed job producing no duplicate state change.

## Phase 4 — Audit trail and sensitive data (~45 min)

Goal: record significant actions without leaking secrets.

- Append-only `AuditLog` entity/table: `actorId`, `action` (`CREATED | ASSIGNED | DECISION | RISK_RESULT`), `applicationId`, `createdAt`, and small non-sensitive metadata (e.g. from/to status). No update or delete endpoints.
- Never log passwords, tokens or raw secrets; add a redaction decorator/serializer so owner email and phone are masked in list responses (e.g. `j***@example.com`), with full values only where the policy allows.
- Document in README which fields need field-level encryption at rest (owner contact, processing details) and why it is deferred here. `shortcut:` plaintext columns in Postgres with documented encryption targets; add column-level encryption or a vault before handling real customer data.

Exit: tests assert audit rows exist for creation, assignment and decision, and that no secret appears in logs or responses.

## Phase 5 — Testing and cleanup (~1 h)

Goal: make the quality bar demonstrable.

- Unit specs (`*.spec.ts` beside the code) for the transition map, ownership policy and worker idempotency guard — pure functions where possible, no Nest app needed.
- Supertest integration/e2e specs in `test/` for auth, lifecycle, risk processing and the explicit bypass attempts (cross-user SALES read/update, non-assigned reviewer decision, forged role in JWT). Use test DB/Redis containers from Phase 0 config, never production values.
- Resolve or document the Node 22 test-runner baseline; run `npm run build`, `npm run lint`, `npm test`, `npm run test:e2e`.

Exit: commands pass, or the known baseline failure is explicitly documented with the fix chosen in Phase 0.

## Phase 6 — Documentation and submission (~30 min)

Goal: hand off a reviewable repository.

- README: setup, env vars, migrations, test commands, architecture/trade-offs, AI-assistance disclosure and verification steps.
- Trade-offs to state plainly: Postgres for audit instead of Mongo, stubbed KYB instead of a real provider, static seed users, encryption documented but not implemented.
- Confirm public repo includes source, tests, migrations, docs; grant reviewer access including `@lbaral-vp`.
- Skip optional webhook, MongoDB audit store and separate ADR unless all core phases are complete and green.

## Guardrails (check before submission)

- No committed secrets/keys/credentials, no real personal or card data.
- No authorization or object-level bypass anywhere in the API.
- Every phase ends with a runnable check; do not move on with a broken build/test baseline.
- Ordering matters: infrastructure → auth → lifecycle → risk → audit → tests → docs; each later phase depends on the earlier ones.

Skipped: implementation of any kind (per request) and the optional enhancements above. Risk: the Node 22/ts-jest baseline failure is unresolved until Phase 0 decides Node 24 vs. Jest ESM config; that decision can delay the testing phase if left late.
