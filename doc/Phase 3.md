# Phase 3 — asynchronous risk review (step-by-step)

Goal: submitting an application creates one `PENDING` risk-review row and enqueues one BullMQ job for that `(applicationId, submissionVersion)`. A worker calls a deterministic stub KYB provider, persists `COMPLETED` with a result or `FAILED` after retries are exhausted, and writes exactly one `RISK_RESULT` audit row per completed review. Replaying a job or enqueueing the same submission twice must not duplicate state changes or audit rows.

Baseline verified in the repo today:

- `risk_reviews` and its `risk_review_status` enum already exist in `InitialSchema1796289721920`. The table has the unique key `(application_id, submission_version)`, the `result` jsonb default, and `ON DELETE CASCADE` to `merchant_applications`. **Phase 3 adds one index, not a table.**
- `src/database/entities/risk-review.entity.ts` already defines `RiskReview` and `RiskReviewStatus`. The entity's `@Unique` matches the migration.
- `audit_logs` and its `audit_action` enum already exist in the initial migration. `src/database/entities/audit-log.entity.ts` defines `AuditLog` and `AuditAction.RISK_RESULT`. There is no audit module yet.
- `QueueModule` already calls `BullModule.forRootAsync` with `REDIS_HOST`/`REDIS_PORT`; `AppModule` imports it. No queue is registered, and there is no producer, worker or processor.
- `ApplicationsService.update` currently increments `submissionVersion` and sets `SUBMITTED` inside `ApplicationsRepository.mutateLocked`, but writes no `risk_reviews` row and enqueues no job.
- There is no `src/risk` module.
- `QueueModule` only sets Redis host/port; no prefix or separate test Redis database is configured.

Prerequisite: Phase 2 exit is green. `npm run build`, `npm run lint`, `npm test` and `npm run test:e2e` must pass for the existing lifecycle before adding queue code. Confirm the Phase 1 test-runner decision (Node 24+/ts-jest or equivalent) is applied; retry tests cannot wait for a broken runner.

Non-goals for this phase: a real KYB/HTTP provider or webhook signature handling, gating assignment or decisions on a completed risk review, reviewer queues or extra API endpoints, retrying a permanently `FAILED` review, a transactional outbox, and the rest of the Phase 4 audit trail (creation/assignment/decision audit rows and contact-email masking).

## Decisions to confirm before coding

1. **Submit transaction boundary** — recommend inserting the `PENDING` risk-review row in the same DB transaction as the `submissionVersion` increment and status update. Enqueue to BullMQ **after the transaction commits**. A job enqueued inside the transaction can be picked up before the commit and see no row; a rolled-back transaction must not leave a queue job behind.
2. **Enqueue failure** — without an outbox, a Redis failure after commit must not turn a committed submit into a 5xx. Recommend catching the queue-add error, logging a sanitized message, and best-effort marking the `PENDING` row `FAILED` with a fixed enqueue error message. Document this as a shortcut; add a transactional outbox or reconciler before production if automatic recovery is required.
3. **Stub provider** — inject a `RiskProvider` token with `StubRiskProvider`. Derive `PASSED`/`FLAGGED` deterministically from the application UUID so tests repeatable, and return only `{ outcome }`. No real network call, signature check, or PII in the result.
4. **Final-failure handling** — keep retry attempts in BullMQ. In the processor catch block, write `FAILED` + `error_message` only on the last attempt (`job.attemptsMade + 1 >= job.opts.attempts`), then rethrow so BullMQ marks the job failed. Earlier attempts rethrow without touching the row.
5. **Risk status in API responses** — recommend deferring. The current state is the `risk_reviews` row for the application's current `submissionVersion`; Phase 3 tests verify it in the database. Add a read-only derived `riskReview` summary to application GET/list responses in a follow-up only if the client needs it on the application payload.
6. **Audit write ownership** — until Phase 4 introduces the shared audit module, write the `RISK_RESULT` row inside the risk repository's completion transaction. Phase 4 can route all audit writes through one service without changing the transaction requirement.

## Files touched

Modify:

- `src/database/entities/risk-review.entity.ts` (add one `@Index` decorator)
- `src/applications/applications.service.ts` (submit side effect)
- `src/applications/applications.repository.ts` (pass the transaction manager to `mutateLocked` callbacks)
- `src/applications/applications.module.ts` (import `RiskModule`)
- `src/applications/applications.repository.spec.ts` (update callback assertion if manager is passed)
- `src/app.module.ts` only if `RiskModule` is not loaded through `ApplicationsModule`

Add:

- `src/database/migrations/<timestamp>-RiskReviewIndexes.ts`
- `src/risk/risk.constants.ts`
- `src/risk/risk.module.ts`
- `src/risk/risk.service.ts`
- `src/risk/risk-review.repository.ts`
- `src/risk/risk-review.processor.ts`
- `src/risk/providers/risk-provider.interface.ts`
- `src/risk/providers/stub-risk.provider.ts`
- Specs: `src/risk/providers/stub-risk.provider.spec.ts`, `src/risk/risk-review.processor.spec.ts`, `src/risk/risk-review.repository.spec.ts`, `test/risk-review.e2e-spec.ts`

## Step 0 — Verify the Phase 2 baseline and schema

1. Confirm the Phase 2 exit: create, update, submit, assign, decide, list filtering and pagination work, and the submit path increments `submissionVersion` exactly once.
2. Run `npm run build`, `npm run lint` and `npm test` — all green before adding risk code.
3. Start local infra (`docker compose up -d`), run `npm run migration:run`, and confirm Redis responds (`redis-cli ping`).
4. Run `npm run typeorm -- schema:log -d src/database/data-source.ts` and confirm it reports no changes. `risk_reviews`, `audit_logs` and their enums already exist; if `schema:log` wants to create them or alter the table, fix the entity/migration drift before proceeding.
5. Confirm the seeded `ADMIN`, `REVIEWER` and `SALES` users exist and that a Phase 2 submit currently leaves `risk_reviews` empty.

## Step 1 — Risk-review index migration

The table and unique key already exist; only the pending/failed lookup index is missing.

1. Add `@Index('idx_risk_reviews_status_created_at', ['status', 'createdAt'])` to `RiskReview` in `src/database/entities/risk-review.entity.ts`.
2. Generate the migration:
   `npm run migration:generate -- src/database/migrations/RiskReviewIndexes`
3. Review the generated file. It must contain only `CREATE INDEX "idx_risk_reviews_status_created_at"` and the matching `DROP INDEX` in `down`. It must not create or alter `risk_reviews`, `audit_logs`, enums or constraints.
4. Run `npm run migration:run` twice (the second run reports no pending migrations) and re-run `schema:log` (empty).
5. Verify in `psql` that `\d risk_reviews` shows both the existing unique constraint `uq_risk_reviews_application_version` and the new `idx_risk_reviews_status_created_at` index.
6. Do not add a `risk_status` column to `merchant_applications`; current state is derived from the `risk_reviews` row for the application's current `submissionVersion`.

## Step 2 — Risk module, constants and provider

1. Add `src/risk/risk.constants.ts`:
   - `RISK_REVIEW_QUEUE = 'risk-review'`
   - `RISK_REVIEW_JOB = 'risk-review'`
   - `riskReviewJobId(applicationId, submissionVersion)` returning `` `risk-${applicationId}-${submissionVersion}` ``. Do not put `:` in a BullMQ custom job id.
   - default job options: `attempts: 3`, `backoff: { type: 'exponential', delay: 5000 }`, `removeOnComplete: { count: 1000 }`, `removeOnFail: { count: 1000 }`. Export the options so tests can override the backoff delay.
   - `RiskReviewJobData` interface: `{ applicationId: string; submissionVersion: number }`, nothing else.
2. Add the provider contract:
   - `RiskProvider.assess(input: { applicationId: string; submissionVersion: number }): Promise<{ outcome: 'PASSED' | 'FLAGGED' }>`
   - Injection token `RISK_PROVIDER`.
3. Add `StubRiskProvider`:
   - Pure deterministic outcome from `applicationId` (for example, sum the UUID's hex digits and use even/odd for `PASSED`/`FLAGGED`). Export the pure helper for unit tests.
   - Return `{ outcome }` only. Do not call the network, log the application, or include email/business fields.
   - Add a `shortcut:` comment: stub KYB only; replace with an HTTP provider that has timeouts and retry classification when a real contract exists.
4. Add `RiskReviewsRepository` with TypeORM queries only:
   - `insertPending(applicationId, submissionVersion, manager?)`: insert `RiskReview` with `application: { id: applicationId }`, `submissionVersion`, `status: PENDING`, `result: {}`, `errorMessage: null`, `completedAt: null`. Use the supplied transaction manager when called from the submit transaction.
   - `completePending(applicationId, submissionVersion, result)`: open one transaction and run `UPDATE risk_reviews SET status = 'COMPLETED', result = :result, error_message = NULL, completed_at = now() WHERE application_id = :id AND submission_version = :version AND status = 'PENDING'`. If affected rows is `1`, insert `AuditLog` in the same transaction with `application: { id }`, `actor: null`, `action: RISK_RESULT`, `metadata: { submissionVersion, outcome: result.outcome }`. Return `true` only when the state changed; return `false` for a replay or missing row. Use a conditional update, not a read-then-write.
   - `failPending(applicationId, submissionVersion, errorMessage)`: conditional `UPDATE ... SET status = 'FAILED', error_message = :message, completed_at = now() WHERE ... AND status = 'PENDING'`. Return whether a row changed. Do not write an audit row for a failed review.
   - Sanitize/truncate `errorMessage` in the repository or caller; never persist stack traces, request bodies, tokens or PII.
5. Add `RiskService`:
   - `createPendingReview(applicationId, submissionVersion, manager)`: delegates to the repository.
   - `enqueueReview(applicationId, submissionVersion)`: `queue.add(RISK_REVIEW_JOB, { applicationId, submissionVersion }, { ...defaults, jobId: riskReviewJobId(...) })`. Duplicate adds for the same retained `jobId` are ignored by BullMQ.
   - On queue-add failure, catch, log a sanitized warning without payload/PII, and best-effort call `failPending(applicationId, submissionVersion, 'Failed to enqueue risk review')`; do not throw into the already-committed submit request.
6. Add `RiskModule`:
   - `imports: [TypeOrmModule.forFeature([RiskReview, AuditLog]), BullModule.registerQueue({ name: RISK_REVIEW_QUEUE })]`. `BullModule` root config is global from `QueueModule`; do not call `forRootAsync` again.
   - providers: `RiskService`, `RiskReviewsRepository`, `RiskReviewProcessor`, `{ provide: RISK_PROVIDER, useClass: StubRiskProvider }`.
   - exports: `RiskService` only. Repositories stay private.

## Step 3 — Register the processor

1. Add `RiskReviewProcessor` extending `WorkerHost` with `@Processor(RISK_REVIEW_QUEUE)`:
   - `process(job: Job<RiskReviewJobData>)`.
   - Validate the payload shape (UUID application id, positive integer `submissionVersion`); reject malformed jobs as unrecoverable/without DB writes.
   - Call `RiskProvider.assess(job.data)`.
   - Call `RiskReviewsRepository.completePending(...)`. If it returns `false`, this is a replay/already-finalized row: return without writing audit.
   - In the catch block, compute `attempts = job.opts.attempts ?? 1`. If `job.attemptsMade + 1 >= attempts`, call `failPending(...)` with a sanitized error message; then rethrow so BullMQ records the failed job. On earlier attempts, rethrow without changing the row so BullMQ applies exponential backoff.
   - Never write audit from the failure path; only a `PENDING → COMPLETED` update writes `RISK_RESULT`.
2. Keep the processor in `RiskModule` so Nest starts the worker with the app. For tests, the processor method can be invoked directly with a fake `Job` and mocked provider/repository without a live Redis worker.
3. Do not add an HTTP controller for risk reviews in this phase. No endpoint is required to read or replay them; risk rows are observed through the DB and tests.

## Step 4 — Hook submit in `ApplicationsService`

1. Extend `ApplicationsRepository.mutateLocked` so the callback receives the transaction's `EntityManager`: `(app, manager) => void | Promise<void>`. Keep the same bare-row lock, relation reload and save behavior. Update the existing `applications.repository.spec.ts` assertion to match the new callback arguments.
2. In `ApplicationsService.update`, when `dto.status === SUBMITTED` and the transition is allowed:
   - Increment `app.submissionVersion` exactly once (existing behavior).
   - Insert the `PENDING` risk row with that new version via `RiskService.createPendingReview(app.id, app.submissionVersion, manager)` inside the same `mutateLocked` callback/transaction.
   - Remember the submitted `(app.id, app.submissionVersion)` after the callback resolves.
3. After `mutateLocked` commits successfully, call `RiskService.enqueueReview(id, submittedVersion)` once. Do not enqueue from the controller, inside the callback, or on a transaction that later throws.
4. `NEEDS_INFO → DRAFT` must not create a review or enqueue a job. Only a transition whose target is `SUBMITTED` does. `DRAFT → SUBMITTED` and `NEEDS_INFO → SUBMITTED` both create a new version and a new review row.
5. Keep the existing `ApplicationsService` checks order: ownership/policy/editable/transition validation all run before any risk insert. A rejected 403/409/400 request must leave no new `risk_reviews` row and no job.
6. Do not gate assignment or decision on risk status; those Phase 2 rules stay unchanged.
7. If `RiskService.enqueueReview` reports a queue-add failure, still return the successful submit response (the DB commit already happened); the review row is marked `FAILED` as described in Step 2.

## Step 5 — Tests

### Unit

- `stub-risk.provider.spec.ts`: same `applicationId` produces the same outcome, both `PASSED` and `FLAGGED` are reachable, the result contains only `outcome`, and no input mutation occurs.
- `risk-review.processor.spec.ts` using a fake `Job` and mocked provider/repository:
  - success calls `completePending` once and returns; `completePending` returning `false` performs no audit path.
  - first/second provider failure rethrows and never calls `failPending` when `opts.attempts === 3` and `attemptsMade` is `0` or `1`.
  - final attempt (`attemptsMade === 2`, `opts.attempts === 3`) calls `failPending` once with a sanitized message and rethrows.
  - malformed payload performs no provider, repository or audit call.
- `risk-review.repository.spec.ts` (mock `DataSource`/manager if matching the existing repository spec style):
  - `completePending` uses a conditional `PENDING` update and inserts one `RISK_RESULT` audit row only when one row changed.
  - replay (`affected === 0`) inserts no audit row.
  - `failPending` updates only `PENDING` and inserts no audit row.
  - update and audit insert use the same transaction manager; an audit insert failure propagates and rolls back the update.

### E2E (`test/risk-review.e2e-spec.ts`)

Use the Phase 1/2 test database and seeded users, plus local Redis from compose. Clean up in FK-safe order before each test: delete `audit_logs`, then `risk_reviews`, then `merchant_applications` (the `audit_logs` FK to applications is `RESTRICT`); users stay seeded. Drain/obliterate the test queue or use a unique queue prefix between tests so stale jobs cannot leak across cases. Override queue job options with a small backoff delay (for example `10ms`) for retry tests so they do not wait 5s/10s; keep the production default at ~5s exponential.

Cover at minimum:

1. **Submit creates one review and one job** — SALES creates an app, submits it via `PATCH`; DB shows `submissionVersion = 1` and exactly one `risk_reviews` row for `(applicationId, 1)`; before/without processing the row is `PENDING`; queue has the deterministic job id `risk-${applicationId}-1`.
2. **Worker completes deterministically** — let the worker process the queued job (or trigger it through the test module); the row becomes `COMPLETED` with `result.outcome` equal to the stub helper's outcome and a non-null `completed_at`; exactly one `audit_logs` row exists with `action = 'RISK_RESULT'`, `actor = null`, metadata containing only `submissionVersion` and `outcome`, and no contact email/business name.
3. **Replay is idempotent** — invoke the processor again with the same `(applicationId, submissionVersion)` or enqueue the same job id again; the row stays `COMPLETED` with the original result and the audit count stays one.
4. **Retry then succeed** — override `RISK_PROVIDER` with a test provider that fails once or twice then returns an outcome; job attempts use the configured backoff; eventually the row is `COMPLETED`, audit count is one, and no `FAILED` row is written by intermediate attempts.
5. **Exhausted retries become FAILED** — override the provider to fail all attempts; after three attempts the row is `FAILED`, `error_message` is a sanitized message, `completed_at` is set, and there is no `RISK_RESULT` audit row. A replay after failure changes nothing.
6. **Resubmission is a new version and new review** — take an app through `SUBMITTED → UNDER_REVIEW → NEEDS_INFO → SUBMITTED`; the new submit increments `submissionVersion` to 2, inserts a second `PENDING` row for version 2, and leaves the version-1 row/history intact. Each completed version gets its own audit row.
7. **Non-submit paths write nothing** — create, edit without status change, `NEEDS_INFO → DRAFT`, and rejected 403/409 requests leave `risk_reviews` and `audit_logs` counts unchanged and enqueue no job.
8. **No accidental gating** — assigning a reviewer or deciding does not require the risk row to be `COMPLETED` (Phase 2 behavior still holds); existing Phase 2 scope/ownership tests still pass.

## Step 6 — Phase 3 exit checklist

- [ ] `npm run build`, `npm run lint`, `npm test`, `npm run test:e2e` pass.
- [ ] `npm run migration:run` is idempotent; `schema:log` is empty; `idx_risk_reviews_status_created_at` exists and the unique `(application_id, submission_version)` constraint is unchanged.
- [ ] Submit commits the status/version change and inserts exactly one `PENDING` `risk_reviews` row in the same transaction; no row is created on create/edit/non-submit or rejected requests.
- [ ] A job is enqueued only after commit with payload `{ applicationId, submissionVersion }` and `jobId = risk-${applicationId}-${submissionVersion}`; duplicate enqueue for the same version is deduplicated while the job is retained.
- [ ] Worker stores a deterministic `PASSED` or `FLAGGED` outcome under `result` and sets `COMPLETED` + `completed_at`; there is no network call or PII in the result.
- [ ] Transient provider errors retry up to 3 attempts with exponential backoff; after exhaustion the row is `FAILED` with sanitized `error_message` and no audit row.
- [ ] Exactly one `RISK_RESULT` audit row (actor null, metadata `{ submissionVersion, outcome }`) exists per completed review; replaying a job or re-enqueueing the same version adds no row.
- [ ] `NEEDS_INFO → SUBMITTED` creates a new version and a new review row; earlier rows remain intact.
- [ ] Existing Phase 2 authorization, ownership, transition and pagination tests remain green; assignment/decision are not gated on risk status.
- [ ] Logs and persisted messages contain no tokens, passwords, contact emails, business names or raw request bodies.
- [ ] README/notes mention the stubbed provider, no outbox/reconciler shortcut, and the queue retry/retention defaults.

## Phase 4 handoff

- Phase 4 adds `CREATED`, `ASSIGNED` and `DECISION` audit rows plus the shared audit writer and contact-email masking. Keep the existing `RISK_RESULT` row shape (`actor` null, metadata limited to `submissionVersion` and `outcome`) and route all audit inserts through the shared audit abstraction when it exists.
- Do not move risk-review writes into the controller or expose replay endpoints. If a read-only risk summary is added later, derive it from the `risk_reviews` row matching the application's current `submissionVersion`; do not add a `risk_status` column to `merchant_applications`.
- Preserve the conditional `PENDING` update and audit-in-same-transaction pattern; any new worker side effect must remain idempotent under BullMQ retries and replays.

## Risks and shortcuts

- **No transactional outbox** — the `PENDING` row and submit status are atomic, but the queue add happens after commit. If Redis is unavailable, the submit still succeeds and the review is marked `FAILED` best-effort with no automatic retry. Add an outbox/reconciler before relying on this under real outages.
- **Stub provider only** — deterministic local outcome, no real KYB call, no signature verification, no timeout/error classification contract. Replace behind `RiskProvider` when a real provider exists.
- **Idempotency lives in the DB conditional update** — `jobId` deduplication only applies while BullMQ retains the job. The `WHERE status = 'PENDING'` update plus the unique `(application_id, submission_version)` key is the real guard; never replace it with a read-then-write.
- **Final-attempt detection** — use `job.attemptsMade + 1 >= (job.opts.attempts ?? 1)` in the processor; do not rely on a `failed` event alone because it can fire after a retry is scheduled in other configurations.
- **Backoff testing** — production defaults (5s exponential, 3 attempts) are intentionally slow; tests must override the delay, not wait on the default.
- **Audit write is local to the risk repository in Phase 3** — intentional until Phase 4 introduces the shared audit module; keep it transactional with the `COMPLETED` update.
- **Risk status is not exposed in application responses in this phase** — clients see it only via DB/worker tests; add a read-only derived field later if required by the product contract.
- **Time** — about 1.5–2 hours including tests; the retry/exhaustion e2e cases are the slowest part.
- **No secrets or PII** — never log job payloads, tokens, contact emails or business details; `error_message` must be sanitized and bounded.
