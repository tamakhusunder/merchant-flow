# Phase 2 — application lifecycle (step-by-step)

Goal: a merchant application that can be created, read, edited while editable, listed with status filtering and pagination, assigned to a reviewer, and decided by the assigned reviewer — with every object-level rule enforced in one shared policy and every illegal transition rejected with 409.

Baseline verified in the repo today:

- `src/database/entities/merchant-application.entity.ts` already defines the entity, `ApplicationStatus` and `ApplicationDecision`, plus the `decision_reason` check constraint.
- `InitialSchema1796289721920` already creates `merchant_applications`, both enums, both FKs and the check constraint. **Phase 2 needs indexes, not a new table.**
- There is no `src/applications` module, controller, service, DTO or transition map.
- Phase 1 is partly implemented: `UsersService`, password hashing, env validation, the exception filter, Swagger and the DB/queue modules exist. `src/auth`, the guards, `ApplicationPolicy` and the seed script are still missing.
- `src/main.ts` already installs the global `ValidationPipe`, `AllExceptionsFilter` and Swagger bearer auth.
- The filter derives `errorCode` from the HTTP status (`FORBIDDEN`, `CONFLICT`, `NOT_FOUND`, `BAD_REQUEST`); use standard Nest exceptions unless Phase 1 adds a custom `ApiException`.
- The entity uses `createdBy` / `assignedReviewer` relations and has **no scalar `createdById` / `assignedReviewerId`**. Query through the relations and map the ids for the policy/response; do not add duplicate FK columns.

Prerequisite: finish Phase 1 first. Without `JwtAuthGuard`, `RolesGuard`, `@CurrentUser()`, `ApplicationPolicy` and seeded users, the endpoints below cannot be protected or tested. If Phase 1 is not green, stop and complete it.

Non-goals for this phase: risk review rows and BullMQ jobs (Phase 3), audit rows (Phase 4), contact-email masking (Phase 4), reassignment while `UNDER_REVIEW`, reviewer queues with risk results, optimistic-locking version columns, and the assignment's richer fields (`legalBusinessName`, `businessType`, owner phone, requested volume/currency) — those are documented shortcuts, not part of the core flow.

## Decisions to confirm before coding

1. **Submit shape** — recommend `PATCH /applications/:id { "status": "SUBMITTED" }` as the docs specify, rather than a new `POST /:id/submit`. Data edits and the submit transition can happen in one request.
2. **Who may be assigned** — if Phase 1 keeps "only the assigned user decides", the assign endpoint must accept an active `REVIEWER` **or** `ADMIN`, so an ADMIN can assign themselves before deciding. If you prefer "ADMIN decides anything", relax `canDecide` and keep assignment to `REVIEWER` only.
3. **Reassignment** — recommend assignment only from `SUBMITTED`; an `UNDER_REVIEW` application cannot be reassigned in Phase 2 (409). Reassignment is a later enhancement.
4. **Resubmission state** — keep the previous `assignedReviewerId` and the last `decision` / `decisionReason` when a `NEEDS_INFO` application is resubmitted. Status is authoritative; the next decision overwrites the decision fields. A fresh assignment is still required to move `SUBMITTED → UNDER_REVIEW`.
5. **Concurrency** — use a transaction plus a row lock (or a conditional update) for submit, assign and decide, so two concurrent requests cannot double-increment `submissionVersion` or decide twice.

## Files touched

Modify: `src/database/entities/merchant-application.entity.ts` (indexes only), `src/app.module.ts`.

Add:

- `src/database/migrations/<timestamp>-ApplicationIndexes.ts`
- `src/applications/applications.module.ts`
- `src/applications/applications.controller.ts`
- `src/applications/applications.service.ts`
- `src/applications/applications.repository.ts`
- `src/applications/application-status.transitions.ts`
- `src/applications/dto/create-application.dto.ts`
- `src/applications/dto/update-application.dto.ts`
- `src/applications/dto/list-applications-query.dto.ts`
- `src/applications/dto/assign-application.dto.ts`
- `src/applications/dto/decision.dto.ts`
- `src/applications/dto/application-response.dto.ts`
- `src/applications/mappers/application-response.mapper.ts`
- Specs: `src/applications/application-status.transitions.spec.ts`, `src/applications/applications.repository.spec.ts`, optional `src/applications/applications.service.spec.ts`, `test/applications.e2e-spec.ts`

## Step 0 — Verify the Phase 1 and schema baseline

1. Confirm Phase 1 exit: login works for all three roles, protected routes reject missing tokens, `ApplicationPolicy` is unit-tested, and `npm run seed` created the demo users.
2. Run `npm run build`, `npm run lint` and `npm test` — all green before adding domain code.
3. Start local infra (`docker compose up -d`), run `npm run migration:run`, and confirm `merchant_applications` exists.
4. Run `npm run typeorm -- schema:log -d src/database/data-source.ts` and confirm it reports no changes. If it reports drift, fix the entity/migration mismatch before adding indexes.
5. Record the ids of the seeded ADMIN, REVIEWER and SALES users for manual curl checks.

## Step 1 — Entity indexes and migration

The table already exists; only the target indexes are missing.

1. Add `@Index` decorators to `MerchantApplication`:
   - `idx_merchant_applications_status_created_at` on `['status', 'createdAt']`
   - `idx_merchant_applications_created_by_status` on `['createdBy', 'status']`
   - `idx_merchant_applications_assigned_reviewer_id` on `['assignedReviewer']`
2. Use ascending index columns. Postgres can scan an ascending index backwards for `ORDER BY created_at DESC`, so the docs' `DESC` is not required and TypeORM metadata stays simple.
3. Generate the migration with `npm run migration:generate -- src/database/migrations/ApplicationIndexes`. Review it: it must contain only `CREATE INDEX` / `DROP INDEX`, never table or enum changes. If it wants to alter the table, stop and fix the drift.
4. Run `npm run migration:run` twice (second run reports no pending migrations) and re-run `schema:log` (empty).
5. Verify with `\d merchant_applications` in `psql` that the three indexes exist.
6. Do **not** add scalar FK columns. Load `createdBy` / `assignedReviewer` relations where needed and map `createdBy.id` / `assignedReviewer?.id` into the policy and response.

## Step 2 — One transition map

Add `src/applications/application-status.transitions.ts`:

```ts
export const ALLOWED_TRANSITIONS: Readonly<
  Record<ApplicationStatus, readonly ApplicationStatus[]>
> = {
  DRAFT: [ApplicationStatus.SUBMITTED],
  SUBMITTED: [ApplicationStatus.UNDER_REVIEW],
  UNDER_REVIEW: [
    ApplicationStatus.APPROVED,
    ApplicationStatus.REJECTED,
    ApplicationStatus.NEEDS_INFO,
  ],
  NEEDS_INFO: [ApplicationStatus.DRAFT, ApplicationStatus.SUBMITTED],
  APPROVED: [],
  REJECTED: [],
};

export const EDITABLE_STATUSES: readonly ApplicationStatus[] = [
  ApplicationStatus.DRAFT,
  ApplicationStatus.NEEDS_INFO,
];

export function canTransition(from, to): boolean;
export function assertTransition(from, to): void; // ConflictException, 409
export function assertEditable(status): void;    // ConflictException, 409
```

Rules encoded here, not in controllers:

- `DRAFT → SUBMITTED` — submit; increment `submissionVersion`.
- `SUBMITTED → UNDER_REVIEW` — ADMIN assignment.
- `UNDER_REVIEW → APPROVED | REJECTED | NEEDS_INFO` — assigned reviewer decision.
- `NEEDS_INFO → DRAFT | SUBMITTED` — edit, then optionally resubmit.
- `APPROVED` / `REJECTED` are terminal; every other pair is 409.
- Editable only in `DRAFT` and `NEEDS_INFO`; editing `SUBMITTED`, `UNDER_REVIEW`, `APPROVED` or `REJECTED` is 409.

## Step 3 — DTOs and response shape

1. `CreateApplicationDto`:
   - `businessName`: `@IsString()`, `@Length(1, 255)`, trim.
   - `registrationNumber`: `@IsString()`, `@Length(1, 255)`, trim.
   - `contactEmail`: `@IsEmail()`, `@MaxLength(255)`, trim/lowercase.
   - No `status`, `createdBy`, `submissionVersion`, `decision` or `assignedReviewerId`; global whitelist + `forbidNonWhitelisted` rejects them.
2. `UpdateApplicationDto`: the same three fields, all optional, plus optional `status` restricted with `@IsIn([ApplicationStatus.SUBMITTED, ApplicationStatus.DRAFT])`. Reject an empty body with 400 in the service.
3. `ListApplicationsQueryDto`:
   - `status?`: `@IsEnum(ApplicationStatus)`.
   - `page = 1`: `@Type(() => Number)`, `@IsInt()`, `@Min(1)`.
   - `limit = 20`: `@Type(() => Number)`, `@IsInt()`, `@Min(1)`, `@Max(100)`.
4. `AssignApplicationDto`: `reviewerId`: `@IsUUID('4')`.
5. `DecisionDto`: `decision`: `@IsEnum(ApplicationDecision)`; `decisionReason?`: `@IsString()`, `@MaxLength(2000)`, trim. The service requires a non-blank reason for `REJECTED` and `NEEDS_INFO` (400 before the DB check constraint can turn it into a 500).
6. `ApplicationResponseDto`: explicit fields only — `id`, `businessName`, `registrationNumber`, `contactEmail`, `status`, `decision`, `decisionReason`, `submissionVersion`, `createdById`, `assignedReviewerId`, `createdAt`, `updatedAt`. Map from the entity in one mapper; never return the raw entity with relations.

## Step 4 — Service methods and policy enforcement

`ApplicationsService` dependencies: `ApplicationsRepository`, `ApplicationPolicy`, `UsersService`. The service and controller do not import TypeORM. `ApplicationsRepository` owns all queries, transactions and row locks (`create`, `findOneWithRelations`, `findPaginated`, `mutateLocked`); the service keeps policy and state rules inside the `mutateLocked` callback. Cross-module calls go through services only — `ApplicationsModule` imports `UsersModule` and uses `UsersService`, never `UsersRepository`.

Use `ApplicationPolicy` for every object-level decision; controllers only do the coarse `@Roles(...)` check. Error semantics:

- SALES reading/updating a non-owned id → **403**, including a valid random UUID.
- Non-assigned REVIEWER/ADMIN deciding → **403**, including a valid random UUID.
- ADMIN/REVIEWER reading a missing id → **404**.
- Invalid transition or non-editable update → **409**.
- Missing/blank reason for reject/needs-info, or a non-reviewer assignee → **400**.

### `create(actor, dto)`

1. `policy.assertCanCreate(actor)` (ADMIN, SALES).
2. Save `{ ...dto, status: DRAFT, submissionVersion: 0, createdBy: { id: actor.sub }, decision: null, decisionReason: null, assignedReviewer: null }`.
3. Return the mapped response with 201.

### `findOne(actor, id)`

1. Load with `relations: { createdBy: true, assignedReviewer: true }`.
2. For SALES, scope the query by `createdBy: { id: actor.sub }`; if nothing is found, throw 403 (do not distinguish missing from someone else's).
3. For ADMIN/REVIEWER, a missing row is 404.
4. Call `policy.assertCanRead(actor, ownership)` as a second line of defence.
5. Map the response.

### `list(actor, query)`

1. `policy.assertCanListAll(actor)` decides whether the owner filter is needed.
2. Build `where`:
   - optional `status`;
   - for SALES, `createdBy: { id: actor.sub }`;
   - ADMIN/REVIEWER get no owner filter.
3. `findAndCount({ where, relations: { createdBy: true, assignedReviewer: true }, order: { createdAt: 'DESC', id: 'DESC' }, skip: (page - 1) * limit, take: limit })`.
4. Return `{ items: rows.map(toResponse), total, page, limit }`. Filters run before pagination, so `total` is already scoped and status-filtered.

### `update(actor, id, dto)`

1. In a transaction, lock the application row (without relations first, then load relations after the update; locking joined relations can produce `FOR UPDATE` problems in Postgres).
2. Load by id. SALES: if the row is missing or `createdBy.id !== actor.sub` → 403. ADMIN: missing → 404. Then `policy.assertCanUpdate`.
3. `assertEditable(app.status)` → 409 for `SUBMITTED`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`.
4. If `dto.status` is present:
   - `assertTransition(app.status, dto.status)` → 409 on an illegal move;
   - if the target is `SUBMITTED`, increment `submissionVersion` exactly once.
5. Apply the editable fields, save, return the mapped response.
6. `NEEDS_INFO → DRAFT` does not increment the version; `NEEDS_INFO → SUBMITTED` does.

### `assign(actor, id, dto)`

1. `policy.assertCanAssign(actor)` (ADMIN only).
2. In a transaction, lock the row; missing → 404.
3. `assertTransition(app.status, UNDER_REVIEW)` — only `SUBMITTED` is assignable; anything else is 409.
4. Load the reviewer with `UsersService.findActiveById(dto.reviewerId)`; missing → 404. Require `role === REVIEWER` or `role === ADMIN` (decision 2); otherwise 400.
5. Set `assignedReviewer = reviewer`, `status = UNDER_REVIEW`, save, return the mapped response.
6. Reassignment while `UNDER_REVIEW` is intentionally 409 in Phase 2.

### `decide(actor, id, dto)`

1. In a transaction, lock the row.
2. Load by id; if missing → 403 (do not leak existence on the decision endpoint). If `assignedReviewer?.id !== actor.sub` → 403. This applies to ADMIN too under the strict policy.
3. `policy.assertCanDecide(actor, ownership)` as a second check.
4. Map the decision to the target status: `APPROVED → APPROVED`, `REJECTED → REJECTED`, `NEEDS_INFO → NEEDS_INFO`; `assertTransition(app.status, target)` → 409 unless the app is `UNDER_REVIEW`.
5. For `REJECTED` / `NEEDS_INFO`, require a non-blank `decisionReason` (400); trim it. `APPROVED` may carry an optional reason.
6. Set `decision`, `decisionReason`, `status`; save; return the mapped response.
7. A repeated decision after a terminal state is 409; a non-assigned actor is 403 before any state check.

### Concurrency

- Submit, assign and decide each open a transaction and re-read the row under `pessimistic_write`, so the second concurrent request sees the new status and returns 409 instead of double-incrementing or double-deciding.
- If locking the row with relations is awkward, lock the bare application row, perform the update, then reload relations for the response.
- Keep the submit side effect in one method; Phase 3 will add the risk-review insert and queue enqueue there.

## Step 5 — Controller and Swagger

`ApplicationsController` with `@ApiTags('applications')`, `@ApiBearerAuth('bearer')` and `@Controller('applications')`:

| Method | Route | Coarse roles | Body / query | Success |
| --- | --- | --- | --- | --- |
| POST | `/applications` | ADMIN, SALES | `CreateApplicationDto` | 201 |
| GET | `/applications` | ADMIN, REVIEWER, SALES | `ListApplicationsQueryDto` | 200 |
| GET | `/applications/:id` | ADMIN, REVIEWER, SALES | `ParseUUIDPipe` | 200 |
| PATCH | `/applications/:id` | ADMIN, SALES | `UpdateApplicationDto` | 200 |
| POST | `/applications/:id/assign` | ADMIN | `AssignApplicationDto` | 200 |
| POST | `/applications/:id/decision` | ADMIN, REVIEWER | `DecisionDto` | 200 |

- Use `@CurrentUser()` for the actor; do not read `req.user` inline.
- Document 400, 401, 403, 404 and 409 on every route with `@ApiResponse`.
- `ParseUUIDPipe` returns 400 for a malformed id; a valid random UUID follows the 403/404 rules above.
- Swagger is the client for manual verification; keep the DTO examples realistic but non-sensitive.
- Runtime success responses are wrapped as `{ data: <payload> }` by the global `TransformResponseInterceptor`. Use `@ApiSuccessResponse(Model, options)` from `src/common/swagger/api-responses.decorators.ts` so Swagger documents the envelope and payload schema. Error responses stay `{ statusCode, message, errorCode }` and shared error decorators reference `ApiErrorResponseDto`.

## Step 6 — Module wiring

1. `ApplicationsModule` imports `TypeOrmModule.forFeature([MerchantApplication])`, `UsersModule` and `ApplicationPolicyModule`; declares the controller and providers `ApplicationsService` and `ApplicationsRepository` (repository not exported).
2. `ApplicationPolicyModule` provides and exports `ApplicationPolicy`.
3. Add `ApplicationsModule` to `AppModule.imports`.
4. `autoLoadEntities: true` already registers `MerchantApplication` through `forFeature`; no entity glob change is needed.

## Step 7 — Tests

### Unit

- `application-status.transitions.spec.ts`: every allowed pair returns true; every other pair throws 409; terminal states reject everything; the `NEEDS_INFO` loop works; `assertEditable` allows only `DRAFT` / `NEEDS_INFO`.
- `applications.repository.spec.ts`: `mutateLocked` locks with `pessimistic_write`, applies the mutation and reloads relations, returns `null` when missing, and does not save when the callback throws.
- Optional `applications.service.spec.ts`: mock the repository/policy and prove decision-reason validation and the submit version increment without a database.

### E2E (`test/applications.e2e-spec.ts`)

Use the Phase 1 test setup: dedicated `merchant_flow_test` database, migrations, seeded users (SALES A, SALES B, REVIEWER A, REVIEWER B, ADMIN) and a login helper that returns bearer tokens. Delete `merchant_applications` in `beforeEach`; users stay seeded.

Cover at minimum:

1. **Create** — SALES 201 (DRAFT, version 0, owner is the caller); ADMIN 201; REVIEWER 403.
2. **Read** — SALES A reads own 200; SALES A reads SALES B's 403; SALES A reads `randomUUID()` 403; ADMIN/REVIEWER read any 200; REVIEWER reads `randomUUID()` 404.
3. **Update** — SALES A updates own DRAFT 200; SALES A updates SALES B's 403; SALES A updates own SUBMITTED 409; REVIEWER update 403; empty body 400.
4. **Submit** — `PATCH { status: 'SUBMITTED' }` from DRAFT 200 and version 1; second submit 409; `NEEDS_INFO → SUBMITTED` increments the version again; `PATCH { status: 'APPROVED' }` 400 (DTO) or 409 (transition), depending on the DTO restriction.
5. **List** — SALES A sees only own rows; `?status=` filters before pagination; `total` is the scoped count; page 2 returns the remainder; `page=0`, `limit=0`, `limit=101` and an invalid status return 400.
6. **Assign** — ADMIN assigns a REVIEWER 200 and status becomes `UNDER_REVIEW`; non-admin 403; assign a DRAFT 409; assign an unknown reviewer 404; assign a SALES user 400; reassign an `UNDER_REVIEW` app 409.
7. **Decision** — assigned REVIEWER approves 200 and status becomes `APPROVED`; rejects without a reason 400; rejects with a reason 200; requests info 200 and status becomes `NEEDS_INFO`; non-assigned REVIEWER 403 (including `randomUUID()`); SALES 403; decide on DRAFT/SUBMITTED 409; decide twice 409.
8. **Explicit bypass attempts** — the two assignment-mandated proofs live here: SALES cross-user read/update is 403, and a non-assigned REVIEWER cannot decide. This is where Phase 1's deferred object-level e2e finally lands.
9. **Terminal states** — no transition out of `APPROVED` / `REJECTED` returns 200; every attempt is 409.

Keep the test database cleanup simple in Phase 2 (no audit/risk rows yet). When Phase 3/4 add child rows, update the cleanup or rely on the documented cascade.

## Step 8 — Phase 2 exit checklist

- [ ] `npm run build`, `npm run lint`, `npm test`, `npm run test:e2e` pass.
- [ ] `npm run migration:run` is idempotent; `schema:log` is empty; the three indexes exist.
- [ ] Create → submit → assign → decide works manually for the three roles, with `submissionVersion` incrementing once per submit.
- [ ] SALES cross-user read/update is 403, including for a valid random UUID.
- [ ] A non-assigned REVIEWER (and ADMIN) cannot decide, including for a valid random UUID.
- [ ] Only `DRAFT` and `NEEDS_INFO` are editable; every illegal transition is 409.
- [ ] `REJECTED` / `NEEDS_INFO` without a reason is 400, not a database 500.
- [ ] List status filtering and pagination return `{ items, total, page, limit }` with scoped totals.
- [ ] `/docs` shows all six endpoints with bearer auth and the error responses.
- [ ] No risk-review row, BullMQ job or audit row is written yet — those belong to Phases 3 and 4.
- [ ] README/architecture notes are updated with the final endpoint behavior if anything differs from the docs.

## Phase 3 handoff

- On a successful `DRAFT | NEEDS_INFO → SUBMITTED`, Phase 3 inserts `risk_reviews(application_id, submission_version, status = PENDING)` and enqueues `risk-review` with `jobId = risk-${applicationId}-${submissionVersion}`.
- Keep that side effect in the submit method and inside the same transaction where possible; do not enqueue from the controller.
- `submissionVersion` must be incremented exactly once per submit — the job id and the unique `(application_id, submission_version)` key depend on it.
- Do not gate assignment or decisions on the risk review in Phase 2; the current docs allow assignment while the risk result is pending. Revisit only if the product requires a completed risk review first.

## Risks and shortcuts

- **Do not regenerate the table.** The initial migration already owns it; Phase 2 only adds indexes. Review every generated migration for accidental table/enum churn.
- **Relations, not scalar FKs.** Use nested `where` and loaded relations; do not add duplicate `createdById` / `assignedReviewerId` columns just for convenience.
- **Locking plus relations** can generate invalid `FOR UPDATE` SQL in Postgres; lock the bare row, then reload relations.
- **`submissionVersion` races** are the most likely data bug; the row lock (or a conditional update) is not optional.
- **Decision reason** is enforced twice: service 400 and DB check. Keep the service check so a missing reason never surfaces as a 500.
- **403 for a random UUID** on SALES read/update and non-assigned decide is intentional; do not "fix" it to 404.
- **Assignment scope** — only `SUBMITTED` apps are assignable; no reassignment while `UNDER_REVIEW`. Document this if a reviewer expects to swap reviewers.
- **Minimal schema** — `businessName`, `registrationNumber`, `contactEmail` only; the assignment's extra legal/owner/processing fields are a documented shortcut. Add them later with a real migration if required.
- **No audit/risk writes yet** — Phase 2 is intentionally synchronous and side-effect-free beyond the application row.
- **Contact email is unmasked** until Phase 4; do not expose it in logs or tests.
- **Time** — about 1.5–2 hours including tests; e2e coverage for the bypass attempts is the slowest part.
