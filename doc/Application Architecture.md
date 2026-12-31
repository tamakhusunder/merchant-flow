# Merchant Flow — application architecture

How the app is put together, in text diagrams. Current code is only the bare Nest bootstrap (`src/main.ts` → `AppModule` → `GET /`); the modules below are the target from `doc/Phase-wise Development.md`. Data model details live in `doc/Database Architecture.md`.

## Runtime shape

```text
  Client / API caller / Swagger UI (/docs)
              │  HTTP + JSON, Bearer JWT
              ▼
  ┌─────────────────────────────────────────────────────────────┐
  │ src/main.ts — bootstrap                                    │
  │   ValidationPipe (whitelist, forbid extra, transform)       │
  │   AllExceptionsFilter → error { statusCode, message,        │
  │                           errorCode }                        │
  │   SwaggerModule.setup('docs', ...)                          │
  └───────────────────────────┬─────────────────────────────────┘
                              ▼
  ┌─────────────────────────────────────────────────────────────┐
  │ AppModule                                                   │
  │   ConfigModule (global, loads .env)                         │
  │   APP_INTERCEPTOR TransformResponseInterceptor               │
  │     → success { data: <payload> }                            │
  │   TypeOrmModule.forRootAsync   BullModule.forRoot           │
  │  ┌───────────────┐ ┌────────────────┐ ┌──────────────────┐  │
  │  │ AuthModule    │ │ Applications   │ │ RiskModule       │  │
  │  │ login         │ │ Module         │ │ queue producer   │  │
  │  │ JWT strategy  │ │ CRUD + list    │ │ worker/processor │  │
  │  │ guards/roles  │ │ assign/decide  │ │ stub KYB provider│  │
  │  │               │ │ state map      │ │                  │  │
  │  └───────────────┘ └───────┬────────┘ └────────┬─────────┘  │
  │  ┌───────────────┐         │                   │            │
  │  │ AuditModule   │◀────────┴───────────────────┘            │
  │  │ append-only   │  CREATED / ASSIGNED / DECISION /         │
  │  └───────────────┘  RISK_RESULT                             │
  └──────────┬──────────────────────────────┬───────────────────┘
             ▼                              ▼
   ┌─────────────────────┐        ┌─────────────────────┐
   │ PostgreSQL          │        │ Redis               │
   │ users               │        │ BullMQ queue        │
   │ merchant_applications│       │ risk-review jobs    │
   │ risk_reviews        │        │ transient only      │
   │ audit_logs          │        │                     │
   │ migrations table    │        │                     │
   └─────────────────────┘        └─────────────────────┘
```

Data access sits behind one concrete `*.repository.ts` per module (`UsersRepository`, `ApplicationsRepository`). Repositories are private providers: other modules call a module's service, never its repository. Services contain business rules; repositories own TypeORM queries, locks and transactions.

Postgres is the source of truth; Redis holds queue state only. There is no separate Mongo audit store and no webhook surface.

## Synchronous request path

```text
GET /applications/:id  (or POST /decision)
   │
   ├─ JwtAuthGuard     — verify Bearer token, attach { sub, role }, check is_active
   ├─ RolesGuard       — coarse role check (ADMIN / REVIEWER / SALES)
   ├─ Policy check     — SALES: created_by === sub; reviewer: assigned_reviewer_id === sub
   │                     forbidden → 403 even if the id does not exist
   ├─ ValidationPipe   — validate/whitelist DTO, 400 on extra or invalid fields
   ├─ Controller       — thin: parse params, call service
   ├─ Service          — pure transition map; 409 for illegal state changes;
   │                     writes decision / decision_reason on a review decision
   ├─ Repository       — TypeORM query/update/lock/transaction
   ├─ Interceptor      — wraps success payload as { data: payload };
   │                     undefined (204/empty) passes through unchanged
   └─ Filter (errors)  — HttpException → its status, everything else → 500,
                         always { statusCode, message, errorCode }
```

Response contract:

```text
  success: { "data": <endpoint payload> }
  error:   { "statusCode": 404, "message": "Not found", "errorCode": "NOT_FOUND" }
```

Swagger success responses use `@ApiSuccessResponse(Model, options)` from
`common/swagger/api-responses.decorators.ts`, which documents the `{ data }` envelope
and the concrete payload schema. Shared error decorators (`ApiValidationError`,
`ApiAuthErrors`, `ApiNotFound`, `ApiConflict`) reference `ApiErrorResponseDto`.

Role matrix (one shared policy, not per-controller):

```text
             list/read   create   update   assign   decide
  ADMIN        all        yes      yes      yes      yes
  REVIEWER     all        no       no       no       assigned only
  SALES        own only   yes      own only no       no
```

## User flows

Every role starts the same way, then branches on the role in the JWT:

```text
  POST /auth/login { email, password }
        │  hash and is_active checked; no password or secret in the response
        ▼
  JWT { sub, role } → Authorization: Bearer <token> on every call
        │
        ├─ role = SALES    → sales flow
        ├─ role = REVIEWER → reviewer flow
        └─ role = ADMIN    → admin flow
```

### SALES flow

```text
  login
    ├─ POST /applications              → DRAFT, created_by = sub, audit CREATED
    ├─ PATCH /applications/:id         → only own rows, only in DRAFT | NEEDS_INFO
    ├─ PATCH … status = SUBMITTED      → submission_version++, PENDING risk review, job enqueued
    ├─ GET /applications/:id           → own row only
    └─ GET /applications?status=&page= → own rows only, filtered before pagination
             │
             └─ another user's id → 403, even when the id does not exist

  cannot assign, cannot decide
```

### ADMIN flow

```text
  login
    ├─ GET /applications?status=&page= → all rows, no ownership filter
    ├─ GET /applications/:id           → any row
    ├─ POST /applications/:id/assign   → assigned_reviewer_id = reviewer,
    │                                    status → UNDER_REVIEW, audit ASSIGNED
    └─ decision                        → same assigned-reviewer guard as REVIEWER
                                          (assign yourself first if deciding)
```

### REVIEWER flow

```text
  login
    ├─ GET /applications?status=UNDER_REVIEW → all rows; contact email masked in lists
    ├─ GET /applications/:id                 → full contact where policy allows
    └─ POST /applications/:id/decision { decision, decisionReason }
             │  guard: assigned_reviewer_id === sub,
             │  otherwise 403 even for a non-existent id
             │  sets decision / decision_reason, status →
             ├─ APPROVED    → APPROVED
             ├─ REJECTED    → REJECTED
             └─ NEEDS_INFO  → NEEDS_INFO → SALES edits and resubmits
             → audit DECISION with from/to status, no sensitive metadata

  cannot create, cannot assign, cannot decide on unassigned rows
```

### One application across roles

```text
  SALES: create → edit (DRAFT) → submit (version++)
                                   │
                                   ▼
                 risk_reviews: PENDING → COMPLETED (PASSED / FLAGGED)
                                   │
                                   ▼
                          ADMIN: assign a reviewer
                                   │
                                   ▼
                       assigned REVIEWER: decision
                          ├─ APPROVED   → done
                          ├─ REJECTED   → done
                          └─ NEEDS_INFO → SALES edits → submit again (new version)
```

`NEEDS_INFO` is the only loop back into the SALES flow; any other transition (for example `APPROVED → DRAFT`) returns 409.

### Happy path sequence

```mermaid
sequenceDiagram
    actor Sales
    actor Admin
    actor Reviewer
    participant API as Applications API
    participant DB as PostgreSQL
    participant Queue as BullMQ/Redis
    participant Worker as RiskReviewProcessor
    participant Provider as StubRiskProvider

    Sales->>API: POST /applications
    API->>DB: INSERT merchant_applications (DRAFT, submission_version = 0)
    API-->>Sales: 201 Created

    Sales->>API: PATCH /applications/:id { status: SUBMITTED }
    Note over API,DB: One transaction
    API->>DB: UPDATE status = SUBMITTED, submission_version = 1
    API->>DB: INSERT risk_reviews (PENDING, version 1)
    API->>Queue: add risk-review { applicationId, submissionVersion: 1 }
    Note right of Queue: jobId = risk-{applicationId}-1<br/>after commit
    API-->>Sales: 200 OK

    par Async risk review
        Queue->>Worker: process risk-review job
        Worker->>Provider: assess({ applicationId, submissionVersion })
        Provider-->>Worker: { outcome: PASSED | FLAGGED }
        Note over Worker,DB: One transaction
        Worker->>DB: UPDATE risk_reviews SET COMPLETED, result, completed_at<br/>WHERE status = PENDING
        DB-->>Worker: affected = 1
        Worker->>DB: INSERT audit_logs (RISK_RESULT, actor = null)
    and Assignment and decision (not gated on risk completion)
        Admin->>API: POST /applications/:id/assign { reviewerId }
        API->>DB: UPDATE assigned_reviewer_id, status = UNDER_REVIEW
        API-->>Admin: 201 Created

        Reviewer->>API: POST /applications/:id/decision { decision: APPROVED }
        API->>DB: UPDATE decision, status = APPROVED
        API-->>Reviewer: 201 Created
    end

    Note over Sales,DB: NEEDS_INFO loops back to Sales for edits and resubmission<br/>as a new submission_version with a new risk review row
```

## Asynchronous risk path

```text
  submit (status = SUBMITTED, submission_version++)
        │
        ├─ INSERT risk_reviews(application_id, submission_version,
        │                      status = PENDING)
        ├─ queue.add('risk-review', { applicationId, submissionVersion },
        │            { jobId: `risk-${applicationId}-${submissionVersion}`,
        │              attempts: 3, backoff: exponential ~5s })
        ▼
  worker: stub KYB result (deterministic from applicationId)
        │
        ├─ UPDATE risk_reviews SET status = COMPLETED, result = {...},
        │        completed_at = now()
        │     WHERE application_id = ? AND submission_version = ?
        │       AND status = 'PENDING'
        ├─ rows changed = 1 → INSERT audit RISK_RESULT
        ├─ rows changed = 0 → replay, do nothing (idempotent)
        └─ transient error → throw; after retries exhausted set FAILED + error_message
```

The unique key `(application_id, submission_version)` is the idempotency guard; a resubmission creates a new review row while history is kept.

## Frontend and functionality

No frontend is built here; Swagger UI at `/docs` is the only client today. A planned console would be a thin caller — all authorization and state rules stay in the API.

```text
  Browser (planned console)
  ┌───────────┬─────────────────┬────────────────────┬──────────────────┐
  │ Login     │ Applications    │ Application detail │ Review queue     │
  │ email +   │ list            │ create/edit/submit │ assign / decide  │
  │ password  │ status filter   │ (DRAFT,            │ (admin/reviewer) │
  │           │ page + limit    │  NEEDS_INFO)       │                  │
  └─────┬─────┴────────┬────────┴─────────┬──────────┴────────┬─────────┘
        │              │                  │                   │
        ▼              ▼                  ▼                   ▼
  POST /auth/login  GET /applications  GET|PATCH /:id   POST /:id/assign
   → JWT stored     → { data: {        → status =         POST /:id/decision
     on client        items, total,      SUBMITTED on submit
                      page, limit } }
```

Create/edit captures business name, registration number, and contact email; the decision screen records a decision and reason. `contact_email` is masked in lists. No volume/currency fields in this design.

Functionality map:

```text
  login           → AuthModule       → users (hash, is_active)   → JWT {sub, role}
  create / edit   → Applications API → merchant_applications     → audit CREATED
  submit          → Applications API → submission_version++      → risk_reviews PENDING + job
  list / detail   → Applications API → scoped query, masked contact_email
  assign          → Applications API → assigned_reviewer_id      → audit ASSIGNED
  decide          → Applications API → decision / decision_reason → audit DECISION
  risk result     → RiskModule       → risk_reviews status/result → audit RISK_RESULT
  audit history   → AuditModule      → audit_logs (append-only)
```

The FE may hide actions a role cannot perform, but it never enforces policy: the API returns 403 for forbidden objects and 409 for illegal transitions regardless of what the UI shows.

## Planned source layout

```text
src/
  main.ts                         bootstrap, global pipe/filter, Swagger
  app.module.ts                   root imports (Config, TypeORM, Bull, future feature modules)
  app.controller.ts / service.ts  existing GET / demo
  common/dto/
    api-response.dto.ts           ApiSuccessResponseDto<T>, ApiErrorResponseDto
  common/filters/
    all-exceptions.filter.ts      one error shape
  common/interceptors/
    transform-response.interceptor.ts  wraps success as { data: <payload> }
  common/swagger/
    api-responses.decorators.ts   ApiSuccessResponse + shared error docs
    swagger-config.ts             OpenAPI builder
  database/
    data-source.ts                TypeORM CLI config (DB_* env vars)
    entities/                     User, MerchantApplication, RiskReview, AuditLog
    migrations/                   generated, reviewed, idempotent
  auth/                           login, JWT strategy, guards, role/policy checks
  applications/                   DTOs, controller, service, transition map
  risk/                           queue producer + worker module
  audit/                          append-only writer
test/
  app.e2e-spec.ts                 existing e2e smoke test
  *.e2e-spec.ts                   auth, lifecycle, risk, authz bypass attempts
```

Beyond the Nest bootstrap and tests, `src/database/` now holds the DataSource, entities and generated migration; the other paths are targets for later phases. No feature modules in Phase 0 — add `TypeOrmModule.forFeature` modules (or an explicit entities glob) before injecting repositories. No `config/` split: `ConfigModule.forRoot({ isGlobal: true })` is enough.

## Local deployment view

```text
  host
   ├── Nest app          PORT from .env (4000 locally), /docs for API docs
   └── docker compose
        ├── postgres:16-alpine   :5432, named volume, pg_isready healthcheck
        └── redis:7-alpine       :6379, redis-cli ping healthcheck
```

Secrets stay in gitignored `.env`; `.env.example` has placeholders only. Owner contact fields are masked in list responses and flagged for field-level encryption before real customer data.
