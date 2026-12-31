# Phase 4 — audit trail and sensitive data (step-by-step)

Goal: record one append-only audit row for every successful creation, assignment, reviewer decision and completed risk review, inside the same transaction as the domain write. Mask owner contact email in list responses, expose full contact values only where the object policy allows, and keep passwords, tokens, raw secrets and unnecessary PII out of logs, error responses and audit metadata. Document the fields that still need encryption at rest.

Baseline verified in the repo today:

- `audit_logs` and the `audit_action` enum already exist in `InitialSchema1796289721920`. The table has `application_id` (`ON DELETE RESTRICT`), nullable `actor_id` (`ON DELETE SET NULL`), `action`, `metadata` jsonb default `{}` and `created_at`. **Phase 4 adds two indexes, not a table or enum.**
- `src/database/entities/audit-log.entity.ts` already defines `AuditLog` and `AuditAction` (`CREATED`, `ASSIGNED`, `DECISION`, `RISK_RESULT`). There is no `src/audit` module, service or repository.
- `ApplicationsService.create` calls `ApplicationsRepository.create`, which saves the application but writes no audit row and runs outside an explicit transaction. `assign` and `decide` use `mutateLocked`, but write no audit rows.
- Phase 3 (the prerequisite) adds `RISK_RESULT` writes directly inside `RiskReviewsRepository.completePending` and extends `mutateLocked` callbacks with the transaction's `EntityManager`. Phase 4 should route that write through the shared audit service without changing the audit row shape.
- `ApplicationResponseMapper.toApplicationResponse` returns `app.contactEmail` raw for both list and detail responses. There is no masking helper and no contact-visibility policy method.
- `ApplicationResponseDto` is the single response shape for list and detail; the list endpoint returns `items` through the same mapper.
- `AllExceptionsFilter` logs `${method} ${url} ${statusCode}` and logs `String(exception)` for unhandled errors. `String(exception)` can include driver messages with values; Phase 4 should harden that log line.
- `contactEmail` is plaintext in Postgres. There is no owner phone column in the minimal schema; that remains a documented shortcut.

Prerequisite: Phase 3 exit is green. `npm run build`, `npm run lint`, `npm test` and `npm run test:e2e` must pass for the lifecycle and risk worker, and the Phase 3 `RISK_RESULT` rows must already be written on completed reviews.

Non-goals for this phase: audit read/list endpoints, audit retention/partitioning, a change-history UI, adding the skipped application fields (owner phone, legal business name, business type, volume/currency), and actual field-level encryption or a vault. Encryption is documented here and deferred as a shortcut.

## Decisions to confirm before coding

1. **Detail visibility rule** — recommend lists always mask `contactEmail` for every role, while detail responses are full only for ADMIN and the owning SALES user, and for a REVIEWER only when assigned to that application. Unassigned REVIEWERs still read detail (existing read policy) but see the masked email. Mutation responses (create/update by owner/ADMIN, assign by ADMIN, decide by assigned reviewer) stay full for their authorized actor. If product wants every detail reader to see the full email, drop the reviewer-assigned condition; keep the policy method rather than branching in controllers.
2. **Audit fail-closed** — append the audit row in the same transaction as the domain mutation. If the audit insert fails, roll back the application change and return 500; never commit an unaudited action or silently drop the audit row.
3. **Audited actions** — write only `CREATED` on application creation, `ASSIGNED` on successful assignment, `DECISION` on successful review decision (including `NEEDS_INFO`), and keep `RISK_RESULT` for completed risk reviews. Plain field edits and submit have no separate audit row; the risk review and status transitions cover them. Failed/rejected/forbidden requests write no audit row.
4. **Metadata allowlist** — keep metadata to the small fixed shapes below. Never copy request DTOs, `decisionReason`, contact email, business name, registration number, passwords, tokens or headers into metadata. Validate keys at runtime so a future caller cannot widen the shape accidentally.
5. **No audit endpoints** — audit rows are append-only and verified through the database and tests. Do not add update/delete methods or routes. An ADMIN-only read endpoint can be a later addition; it must never expose mutation routes.
6. **Risk-result audit ownership** — move Phase 3's direct `AuditLog` insert onto `AuditService.append(..., manager)` inside the same `completePending` transaction. Row shape stays `{ applicationId, actorId: null, action: RISK_RESULT, metadata: { submissionVersion, outcome } }`.

## Audit metadata shapes

Use these exact key sets; construct literal objects through pure builders rather than spreading DTOs.

| Action | Actor | Metadata keys |
| --- | --- | --- |
| `CREATED` | creating user's `sub` | `{ fromStatus: null, toStatus: 'DRAFT' }` |
| `ASSIGNED` | assigning admin's `sub` | `{ fromStatus: 'SUBMITTED', toStatus: 'UNDER_REVIEW', reviewerId }` |
| `DECISION` | assigned reviewer's `sub` | `{ fromStatus: 'UNDER_REVIEW', toStatus: decision, decision }` (`APPROVED` / `REJECTED` / `NEEDS_INFO`) |
| `RISK_RESULT` | `null` (system worker) | `{ submissionVersion, outcome: 'PASSED' \| 'FLAGGED' }` |

`decisionReason` is intentionally excluded even when non-null. `reviewerId` is the assigned user's id, not email or name.

## Files touched

Modify:

- `src/database/entities/audit-log.entity.ts` (two `@Index` decorators only)
- `src/database/entities/merchant-application.entity.ts` (add the `shortcut:` comment for plaintext contact data; no schema change)
- `src/applications/applications.service.ts` (inject `AuditService`; audit create/assign/decide; mask list/detail; full mutation responses)
- `src/applications/applications.repository.ts` (`create` transaction with manager callback)
- `src/applications/applications.module.ts` (import `AuditModule`)
- `src/applications/applications.repository.spec.ts` (cover create transaction callback)
- `src/applications/mappers/application-response.mapper.ts` (mask option)
- `src/applications/dto/application-response.dto.ts` and `dto/paginated-applications-response.dto.ts` (Swagger description only)
- `src/authorization/application-policy.ts` and `application-policy.spec.ts` (`canViewUnmaskedContact`)
- `src/common/filters/all-exceptions.filter.ts` (safe log line)
- `src/risk/risk-review.repository.ts` and `src/risk/risk.module.ts` (use `AuditService` for `RISK_RESULT`)
- Existing e2e specs: cleanup order and list/detail masking expectations (`test/applications.e2e-spec.ts`, `test/risk-review.e2e-spec.ts`)
- `README.md` (masking, audit, logging and encryption-at-rest documentation)

Add:

- `src/database/migrations/<timestamp>-AuditLogIndexes.ts`
- `src/audit/audit.module.ts`
- `src/audit/audit.service.ts`
- `src/audit/audit.repository.ts`
- `src/audit/audit-metadata.ts`
- `src/common/serialization/redact.ts`
- Specs: `src/common/serialization/redact.spec.ts`, `src/audit/audit-metadata.spec.ts`, `src/audit/audit.service.spec.ts`, `src/common/filters/all-exceptions.filter.spec.ts`, `src/applications/mappers/application-response.mapper.spec.ts`, `test/audit.e2e-spec.ts`

## Step 0 — Verify the Phase 3 baseline and schema

1. Confirm the Phase 3 exit: submit creates one `PENDING` review row and enqueues one job; completion writes `COMPLETED` + result and one `RISK_RESULT` audit row; replay adds nothing; retries end `FAILED` without an audit row.
2. Run `npm run build`, `npm run lint` and `npm test` — all green before adding Phase 4 code.
3. Start local infra (`docker compose up -d`), run `npm run migration:run`, and confirm both Postgres and Redis are healthy.
4. Run `npm run typeorm -- schema:log -d src/database/data-source.ts` and confirm no drift. Do not regenerate `audit_logs`; it already exists.
5. Inspect `\d audit_logs` and confirm the two near-term indexes from the database architecture (`application_id, created_at` and `actor_id, created_at`) are absent before adding them.

## Step 1 — Audit log indexes migration

1. Add `@Index('idx_audit_logs_application_created_at', ['application', 'createdAt'])` and `@Index('idx_audit_logs_actor_created_at', ['actor', 'createdAt'])` to `AuditLog`. Use ascending columns; Postgres can scan backwards for `ORDER BY created_at DESC`.
2. Generate the migration:
   `npm run migration:generate -- src/database/migrations/AuditLogIndexes`
3. Review the generated file. It must contain only the two `CREATE INDEX` statements and matching `DROP INDEX` statements in `down`. It must not create or alter `audit_logs`, enums, constraints or the application table. If it wants table churn, stop and fix drift.
4. Run `npm run migration:run` twice (second run reports no pending migrations) and re-run `schema:log` (empty).
5. Verify with `\d audit_logs` in `psql`. Do not add `updated_at`, soft-delete columns or a unique constraint on audit rows.

## Step 2 — Audit module, append-only repository and metadata guard

1. Add `src/audit/audit-metadata.ts` with pure builders and a key guard:
   - `buildCreatedMetadata()` → `{ fromStatus: null, toStatus: ApplicationStatus.DRAFT }`
   - `buildAssignedMetadata(reviewerId)` → `{ fromStatus: SUBMITTED, toStatus: UNDER_REVIEW, reviewerId }`
   - `buildDecisionMetadata(decision)` → `{ fromStatus: UNDER_REVIEW, toStatus: decision, decision }`
   - `buildRiskResultMetadata(submissionVersion, outcome)` → `{ submissionVersion, outcome }`
   - `assertSafeAuditMetadata(action, metadata)`: check the exact allowed keys per action and reject forbidden keys (for example `email`, `contactEmail`, `phone`, `password`, `passwordHash`, `token`, `decisionReason`, `businessName`, `registrationNumber`, `body`, `headers`). Throw an internal error on a mismatch so a programming mistake rolls back the transaction instead of persisting PII.
   - Keep builders typed so callers cannot pass arbitrary objects without the guard.
2. Add `AuditRepository`:
   - `insert(entry: { applicationId; actorId: string | null; action; metadata }, manager: EntityManager)`: validate with `assertSafeAuditMetadata` and call `manager.getRepository(AuditLog).insert({ application: { id: applicationId }, actor: actorId ? { id: actorId } : null, action, metadata })`.
   - No update/delete/query methods. No `find` history method needed in this phase.
3. Add `AuditService.append(entry, manager: EntityManager): Promise<void>` that requires the caller's transaction manager and delegates to `AuditRepository.insert`. Require the manager so every audit write is atomic with its domain mutation.
4. Add `AuditModule`:
   - `imports: [TypeOrmModule.forFeature([AuditLog])]`
   - providers: `AuditService`, `AuditRepository`
   - exports: `AuditService` only. Keep the repository private.
   - No controller and no HTTP route.
5. Do not log audit writes with raw metadata or actor/application payloads. If an audit failure is logged, log only the action and application id, never the metadata object.

## Step 3 — Wire audit writes into application mutations

1. In `ApplicationsModule`, import `AuditModule` and inject `AuditService` into `ApplicationsService`. Never write audit rows from controllers or repositories.
2. **Create** (`POST /applications`):
   - Change `ApplicationsRepository.create(data, afterCreate?)` to run inside `this.dataSource.transaction`: save the new application with `manager`, call `await afterCreate?.(saved, manager)`, then reload the response with relations using the same manager. If the callback throws, the transaction rolls back the application insert.
   - In `ApplicationsService.create`, after the policy check and save, call `auditService.append({ applicationId: saved.id, actorId: actor.sub, action: AuditAction.CREATED, metadata: buildCreatedMetadata() }, manager)` through that callback.
   - A rejected create (403/400) must leave no application and no audit row.
3. **Assign** (`POST /applications/:id/assign`):
   - Keep the existing policy, transition, reviewer lookup and reviewer-role checks before mutation.
   - Inside the `mutateLocked` callback, after setting `assignedReviewer` and `status = UNDER_REVIEW`, call `auditService.append({ applicationId: app.id, actorId: actor.sub, action: AuditAction.ASSIGNED, metadata: buildAssignedMetadata(reviewer.id) }, manager)`.
   - Capture `fromStatus` before changing status if it is ever reused; for assignment it is `SUBMITTED` by the transition guard. Missing app, unknown reviewer, non-reviewer assignee, non-admin, illegal state or reassignment all throw before the audit call and write no row.
4. **Decide** (`POST /applications/:id/decision`):
   - Inside `mutateLocked`, run the assigned-reviewer check, policy check, transition and reason validation first. Capture `const fromStatus = app.status` before mutation.
   - Set `decision`, `decisionReason` and `status`; then call `auditService.append({ applicationId: app.id, actorId: actor.sub, action: AuditAction.DECISION, metadata: buildDecisionMetadata(dto.decision) }, manager)`.
   - `decisionReason` never enters metadata. A failed decision (non-assigned 403, illegal transition 409, missing reason 400, replay on terminal state 409) writes no audit row. `NEEDS_INFO` is a successful decision and gets one `DECISION` row.
5. **Do not audit** plain field updates, submit, rejected requests, or duplicate/denied calls. Do not add `CREATED`/`ASSIGNED`/`DECISION` writes in controllers.
6. **Risk result refactor**:
   - In `RiskModule`, import `AuditModule`; inject `AuditService` into `RiskReviewsRepository` (or route the completion transaction through `RiskService` and call `AuditService` with the transaction manager).
   - In `completePending`, keep the conditional `PENDING → COMPLETED` update and unique-key guard. Only when the update affects one row, call `auditService.append({ applicationId, actorId: null, action: AuditAction.RISK_RESULT, metadata: buildRiskResultMetadata(submissionVersion, result.outcome) }, manager)` in the same transaction.
   - Remove the direct `AuditLog` insert from the risk repository. A replay (`affected === 0`) or final failure (`FAILED`) writes no audit row. Keep Phase 3's failure path unchanged.
7. Existing Phase 2/3 cleanup must delete `audit_logs` before `risk_reviews` and `merchant_applications` because `audit_logs.application_id` is `ON DELETE RESTRICT`. Update every e2e spec's `beforeEach` cleanup order.

## Step 4 — Mask owner contact data in serializers

1. Add `src/common/serialization/redact.ts` with a pure `maskEmail(email: string): string`:
   - Keep the first character of the local part, replace the rest with `***`, and keep the domain: `jane.doe@example.com` → `j***@example.com`.
   - Handle short local parts (`a@example.com` → `a***@example.com`), missing/invalid strings (return `***`), and never return the original local part. Do not throw in response serialization.
   - Add `maskPhone(phone: string): string` only if a phone field is added later; do not add a `phone` column in this phase.
2. Add a serializer-level redaction option to `toApplicationResponse(app, options?: { maskContactEmail?: boolean })`:
   - Default `maskContactEmail = false` for explicit full-detail/mutation callers; list callers must pass `true`.
   - When true, set `contactEmail: maskEmail(app.contactEmail)`; all other fields unchanged. This is the redaction serializer; do not scatter string slicing in controllers.
3. Update `ApplicationsService` mapping:
   - `list`: map every item with `{ maskContactEmail: true }` for ADMIN, REVIEWER and SALES. Pagination and status filtering stay unchanged; `total` is still the scoped count. Never return raw `contactEmail` in any list item.
   - `findOne`: after loading/ownership policy, determine visibility with `policy.canViewUnmaskedContact(ownership)`; pass `{ maskContactEmail: !canView }`. Keep existing 403/404 behavior unchanged (SALES cross-user and random UUID remain 403).
   - `create`, `update`, `assign`, `decide`: return the full mapped response for the authorized actor (`maskContactEmail: false`); the owning SALES user, ADMIN or assigned REVIEWER is already authorized.
4. Add `ApplicationPolicy.canViewUnmaskedContact(ownership)`:
   - ADMIN → `true`.
   - SALES → `ownership.createdById === actor.sub`.
   - REVIEWER → `ownership.assignedReviewerId === actor.sub`.
   - Keep this decision in the same shared policy class; controllers stay thin. If decision 1 chooses full detail for every authorized reader, return `canRead(ownership)` here and update the unit matrix.
5. Update Swagger/DTO descriptions: `ApplicationResponseDto.contactEmail` is masked in list responses (`j***@example.com`) and full only where the detail policy allows; no new response field or schema change. Update the list response description to mention masking.
6. Do not mask fields needed for authorization or filtering (ids, status, dates, decision). Do not add client-side masking as a substitute for server masking.

## Step 5 — Harden logs and document encryption at rest

1. Update `AllExceptionsFilter`:
   - Log only method, path without query string, HTTP status and, for unhandled errors, a safe error class/name. Replace `String(exception)`, which can contain raw SQL/driver values or sensitive payload text, with something like `exception instanceof Error ? exception.name : 'UnknownError'`.
   - Never log request bodies, headers, `Authorization`, cookies, query strings, DTO values or response bodies. Keep success logs out of the interceptor/filter. Do not log stack traces containing arguments in normal operation.
   - Keep the error response body limited to `{ statusCode, message, errorCode }`; unknown exceptions must still return generic `Internal server error`.
2. Audit existing logging paths: `JwtStrategy`/auth must not log payloads or passwords; seed scripts log emails only (identifiers, not secrets); Phase 3 worker error messages remain sanitized and bounded; never log audit metadata or application fields. If an error message from a provider or validation layer could contain a secret, log only its class/code.
3. Add a `shortcut:` comment near `contactEmail` in `merchant-application.entity.ts` and a README section "Sensitive data, logging and encryption at rest":
   - Sensitive fields today: `merchant_applications.contact_email` (owner contact PII), `decision_reason` free text (may contain business/PII details), `registration_number` (business identifier) and future legal business name, business type, owner phone and requested processing fields (volume/currency).
   - Current storage is plaintext Postgres columns. Field-level encryption or a vault (for owner contact and processing details) is deferred for this take-home; add application-level encryption/KMS or a vault before handling real customer data. State the migration/rotation approach briefly and why it is not implemented here.
   - Document masking rules: lists always mask email; detail full only for ADMIN, owning SALES and assigned REVIEWER; mutation responses full for authorized actors. Phone is not a column yet; apply the same serializer when added.
   - Document audit guarantees: append-only, metadata allowlisted, no audit endpoints, actor null for system risk results, `decisionReason` excluded.
   - Document logging guarantees: method/path/status/error class only; no bodies, headers, tokens, passwords or PII.
   - No real PII, credentials or secrets are committed; `.env` stays gitignored and `.env.example` keeps placeholders.

## Step 6 — Tests

### Unit

- `redact.spec.ts`: `jane.doe@example.com → j***@example.com`, short local part, subdomain, malformed/empty input returns `***`, result never contains the raw local part, no throw.
- `application-policy.spec.ts`: add `canViewUnmaskedContact` cases for ADMIN, SALES owner/non-owner, REVIEWER assigned/unassigned and null reviewer.
- `application-response.mapper.spec.ts`: masked option replaces only `contactEmail`; unmasked option returns raw; no other field changes.
- `audit-metadata.spec.ts`: each builder returns exact keys and values; `assertSafeAuditMetadata` rejects forbidden/extra keys (`contactEmail`, `decisionReason`, `password`, `token`, `businessName`, etc.); no builder accepts an arbitrary object.
- `audit.service.spec.ts`: `append` passes the supplied transaction manager to the repository; actor null is accepted for `RISK_RESULT`; repository/DB failure propagates so the caller rolls back; no update/delete method exists.
- `all-exceptions.filter.spec.ts`: an unhandled error whose message contains a fake email/password/token logs only method/path/status/error class and returns generic 500; a malformed request returns `{ statusCode, message, errorCode }` without body/header values.
- `applications.repository.spec.ts`: `create` opens a transaction, passes `(saved, manager)` to the callback, and a callback throw prevents the application insert from committing; existing `mutateLocked` tests still pass.
- Optional `applications.service.spec.ts`: create/assign/decide call `AuditService.append` with the transaction manager only on success; failed policy/transition/validation paths do not call it; list always maps with masking.

### E2E (`test/audit.e2e-spec.ts` and updates to existing specs)

Use the Phase 1/2/3 test database, seeded users and Redis; clean in order `audit_logs → risk_reviews → merchant_applications` in `beforeEach`; users stay seeded. Update every existing e2e cleanup that deletes applications to match this order.

Cover at minimum:

1. **Creation audit** — SALES creates an application (201); exactly one `audit_logs` row exists with `action = 'CREATED'`, `actor_id = sales.id`, `application_id = created id`, and metadata `{ fromStatus: null, toStatus: 'DRAFT' }`. A REVIEWER create (403) and an invalid create (400) add zero audit rows.
2. **Assignment audit** — ADMIN assigns a SUBMITTED application to a REVIEWER (200); exactly one `ASSIGNED` row exists with actor ADMIN, metadata `{ fromStatus: 'SUBMITTED', toStatus: 'UNDER_REVIEW', reviewerId }`. Failed assign attempts (non-admin 403, unknown reviewer 404, SALES assignee 400, DRAFT 409, already `UNDER_REVIEW` 409) add no rows.
3. **Decision audit** — assigned REVIEWER approves (200); exactly one `DECISION` row exists with actor reviewer id and metadata `{ fromStatus: 'UNDER_REVIEW', toStatus: 'APPROVED', decision: 'APPROVED' }`. Reject without reason (400), reject with reason (200), request-info (200), non-assigned reviewer (403), SALES (403), illegal state (409) and deciding twice (409) each behave as before; only successful decisions add one row each, and `decisionReason` never appears in metadata.
4. **Risk-result audit** — completing a risk review through the worker creates one `RISK_RESULT` row with `actor_id = null` and metadata `{ submissionVersion, outcome }`. Replay/re-enqueue adds no row; final `FAILED` adds no `RISK_RESULT` row. Total audit sequence for create → submit → worker → assign → approve is `CREATED`, `RISK_RESULT`, `ASSIGNED`, `DECISION`.
5. **Atomicity** — exercise at least one forced audit failure (unit/service test with `AuditService.append` throwing, or an e2e override): the corresponding application insert/assignment/decision is rolled back and no partial state or audit row remains.
6. **List masking** — with a known email such as `jane.secret@example.com`, `GET /applications` as SALES (own), ADMIN and REVIEWER returns every item with `contactEmail = 'j***@example.com'`; the raw email does not appear anywhere in the JSON; status filtering and pagination totals stay correct; masked items still carry all other fields.
7. **Detail visibility** — owning SALES, ADMIN and assigned REVIEWER get the raw email on `GET /applications/:id`; unassigned REVIEWER gets the masked email under the recommended policy (still 200); SALES cross-user and random UUID behavior stays 403; ADMIN/REVIEWER random UUID stays 404.
8. **Mutation response visibility** — create/update/assign/decide responses for authorized actors retain the expected full value; no list response leaks it.
9. **No secrets in logs or responses** — spy on `Logger`/capture stdout while exercising login with a wrong password, a valid login, a failed validation with an email/password body, a masked list and a masked detail. Assert captured logs contain no seed password, JWT string, raw `contactEmail`, `passwordHash`, `decisionReason` or request body; login response contains no hash; error bodies contain no stack or input echo; audit metadata contains only allowed keys.
10. **Append-only surface** — no audit HTTP route is exposed; no code path updates or deletes `audit_logs` rows (assert row counts/content are stable across later lifecycle calls).

## Step 7 — Phase 4 exit checklist

- [ ] `npm run build`, `npm run lint`, `npm test`, `npm run test:e2e` pass.
- [ ] `npm run migration:run` is idempotent; `schema:log` is empty; both `audit_logs` indexes exist; no audit table/enum churn.
- [ ] Exactly one audit row is written for each successful creation, assignment, decision and completed risk review; failed/forbidden/invalid/duplicate attempts write none.
- [ ] Audit inserts use the same transaction manager as the domain write; a failed audit insert rolls back the domain change.
- [ ] `RISK_RESULT` goes through `AuditService` and keeps `actor_id = null` and the allowed metadata shape; replay/failure write no audit row.
- [ ] Metadata keys match the table above; no `decisionReason`, email, business name, registration number, password, token or request body appears in any audit row.
- [ ] Lists mask `contactEmail` for every role; detail only returns raw email where `canViewUnmaskedContact` allows; no raw email appears in list JSON.
- [ ] Logs and error responses contain no passwords, tokens, raw contact emails, hashes, bodies or headers; `String(exception)` is removed from the filter log path.
- [ ] README documents the plaintext-at-rest shortcut, fields needing field-level encryption/vault before real data, masking rules, audit guarantees and logging rules.
- [ ] Existing Phase 1–3 auth, ownership, lifecycle and risk tests remain green after cleanup-order and masking updates.
- [ ] No audit update/delete endpoints, no phone column, and no encryption/vault dependency added in this phase.

## Phase 5 handoff

- Phase 5 owns the final consolidated test pass and the Node/Jest baseline check. Keep the audit and masking e2e cases in `test/audit.e2e-spec.ts` and ensure every e2e cleanup deletes `audit_logs` before applications.
- Do not weaken the append-only guarantee or the metadata allowlist to make tests pass; if a reviewer asks for audit history, add a separate ADMIN-only read endpoint without update/delete routes.
- Field-level encryption remains the documented production gap; do not add real PII or credentials while cleaning up examples and docs.

## Risks and shortcuts

- **Plaintext PII at rest** — `contact_email` and future owner/processing fields are plaintext Postgres columns. Masking is response-level only and does not encrypt storage; document and replace with field-level encryption/KMS or a vault before real customer data.
- **Fail-closed audit writes** — an audit insert failure makes the API request fail and rolls back the domain write. That is intentional; do not switch to fire-and-forget auditing without an outbox/reconciliation design.
- **Restrictive FK cleanup** — `audit_logs.application_id` is `ON DELETE RESTRICT`; deleting applications before audit rows will fail. Every test fixture and any future cleanup must delete audit rows first.
- **No audit read endpoint yet** — verification is DB/test based. Adding history later must stay read-only and ADMIN-only; never expose update/delete.
- **Metadata misuse risk** — the runtime allowlist is the guard against accidentally leaking a future DTO field. Keep builders literal and never spread request objects or `decisionReason`.
- **Masking is not authorization** — masking only hides the email representation; the existing ownership/role policy still decides who gets a 200/403/404. Do not replace policy checks with masking.
- **Logging scope** — the filter logs only method/path/status/error class. Do not add request-body logging or debug dumps of exceptions; driver errors can include parameter values.
- **Phone field absent** — the assignment mentions owner/contact information, but the minimal schema has no phone/contact columns; document them as future sensitive fields and apply the same redaction/encryption plan when added.
- **Time** — about 45–60 minutes; updating existing e2e expectations for masked lists and audit cleanup is the slowest part.
