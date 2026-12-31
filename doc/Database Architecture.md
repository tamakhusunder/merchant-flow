# Merchant Flow — database architecture

Scope: PostgreSQL data model for the assignment's core (auth, application lifecycle, risk review, audit). Redis/BullMQ holds transient job state only — it is not a source of truth. No MongoDB, webhook tables, tenants or partitioning. Schema follows the ERD below; Phase 0 wiring (compose, env placeholders) is in place, tables and migrations land in Phases 1–4.

## ERD

```mermaid
erDiagram
    USERS ||--o{ MERCHANT_APPLICATIONS : creates
    USERS o|--o{ MERCHANT_APPLICATIONS : reviews
    MERCHANT_APPLICATIONS ||--o{ RISK_REVIEWS : has
    MERCHANT_APPLICATIONS ||--o{ AUDIT_LOGS : generates
    USERS o|--o{ AUDIT_LOGS : performs

    USERS {
        uuid id PK
        varchar email UK
        varchar password_hash
        varchar name
        enum role
        boolean is_active
    }

    MERCHANT_APPLICATIONS {
        uuid id PK
        varchar business_name
        varchar registration_number
        varchar contact_email
        enum status
        uuid created_by FK
        uuid assigned_reviewer_id FK
        enum decision
        text decision_reason
        int submission_version
        timestamp created_at
        timestamp updated_at
    }

    RISK_REVIEWS {
        uuid id PK
        uuid application_id FK
        int submission_version
        enum status
        jsonb result
        text error_message
        timestamp created_at
        timestamp completed_at
    }

    AUDIT_LOGS {
        uuid id PK
        uuid application_id FK
        uuid actor_id FK
        varchar action
        jsonb metadata
        timestamp created_at
    }
```

## Tables

Enums are PostgreSQL enum types created in the initial migration: `user_role`, `application_status`, `application_decision`, `risk_review_status`, `audit_action`. Adding a value needs `ALTER TYPE ... ADD VALUE`. All timestamps are `timestamptz NOT NULL DEFAULT now()` except `risk_reviews.completed_at`, which is set when the review finishes; `updated_at` is set by the application on write.

### `users` (Phase 1)

| Column | Type / rule |
| --- | --- |
| `id` | `uuid` PK |
| `email` | `varchar(255)` NOT NULL, UNIQUE; stored lowercase |
| `password_hash` | `varchar` NOT NULL; hash only, never plaintext or JWT payload |
| `name` | `varchar(255)` NOT NULL; display name for seeded demo users |
| `role` | enum `user_role`: `ADMIN`, `REVIEWER`, `SALES` |
| `is_active` | `boolean NOT NULL DEFAULT true`; checked at login |
| `created_at`, `updated_at` | timestamps |

Three seeded demo users (one per role). `shortcut:` static demo credentials and fixed reviewer assignment, replace with an identity provider when onboarding real staff. Inactive accounts cannot obtain a token.

### `merchant_applications` (Phase 2)

| Column | Type / rule |
| --- | --- |
| `id` | `uuid` PK |
| `business_name` | `varchar(255)` NOT NULL |
| `registration_number` | `varchar(255)` NOT NULL |
| `contact_email` | `varchar(255)` NOT NULL; sensitive — mask in responses, encrypt at rest later |
| `status` | enum `application_status`: `DRAFT`, `SUBMITTED`, `UNDER_REVIEW`, `NEEDS_INFO`, `APPROVED`, `REJECTED`; default `DRAFT` |
| `created_by` | `uuid` NOT NULL FK → `users(id)` `ON DELETE RESTRICT`; SALES ownership scope |
| `assigned_reviewer_id` | `uuid` NULL FK → `users(id)` `ON DELETE SET NULL`; only this reviewer may decide |
| `decision` | enum `application_decision`: `APPROVED`, `REJECTED`, `NEEDS_INFO`; NULL until a decision is recorded |
| `decision_reason` | `text`, NULL; required for `REJECTED` / `NEEDS_INFO` |
| `submission_version` | `integer NOT NULL DEFAULT 0`; incremented on every submit, links to `risk_reviews` |
| `created_at`, `updated_at` | timestamps |

`decision` is the reviewer's outcome, not a second status: `status` remains the lifecycle state. `shortcut:` no dedicated volume/currency columns; `registration_number` carries the minimum requested processing context. Add explicit processing fields if a reviewer expects them.

### `risk_reviews` (Phase 3)

| Column | Type / rule |
| --- | --- |
| `id` | `uuid` PK |
| `application_id` | `uuid` NOT NULL FK → `merchant_applications(id)` `ON DELETE CASCADE` |
| `submission_version` | `integer` NOT NULL; UNIQUE with `application_id` — one review per submission |
| `status` | enum `risk_review_status`: `PENDING`, `COMPLETED`, `FAILED`; default `PENDING` (lifecycle, not outcome) |
| `result` | `jsonb NOT NULL DEFAULT '{}'`; stub outcome, e.g. `{ "outcome": "PASSED" }` or `FLAGGED`; no PII |
| `error_message` | `text`, NULL; set only when the review ends as `FAILED` |
| `created_at`, `completed_at` | timestamps; `completed_at` NULL until the review finishes |

There is no `risk_status` column on the application: the current risk state is the `risk_reviews` row for the current `submission_version`, with the outcome inside `result`. A resubmission gets a new version and therefore a new review row; history is preserved.

### `audit_logs` (Phase 4)

| Column | Type / rule |
| --- | --- |
| `id` | `uuid` PK |
| `application_id` | `uuid` NOT NULL FK → `merchant_applications(id)` `ON DELETE RESTRICT` |
| `actor_id` | `uuid` NULL FK → `users(id)` `ON DELETE SET NULL`; NULL for system actions such as the risk worker |
| `action` | enum `audit_action`: `CREATED`, `ASSIGNED`, `DECISION`, `RISK_RESULT` |
| `metadata` | `jsonb NOT NULL DEFAULT '{}'`; only from/to status, reviewer id, decision outcome |
| `created_at` | timestamp |

Append-only: no update/delete endpoints. Never put passwords, tokens, emails, phone numbers or request bodies in `metadata`.

## Indexes

Target indexes (explicit indexes are not created by the initial migration yet):

- `users(email)` UNIQUE — login lookup and identity.
- `merchant_applications(status, created_at DESC)` — status-filtered, paginated list.
- `merchant_applications(created_by, status)` — SALES-owned list scoping.
- `merchant_applications(assigned_reviewer_id)` — reviewer's queue.
- `risk_reviews(application_id, submission_version)` UNIQUE — idempotency key and per-submission lookup.
- `risk_reviews(status, created_at)` — pending/failed review lookup.
- `audit_logs(application_id, created_at)`, `audit_logs(actor_id, created_at)` — per-application and per-actor trails.

Filters are applied before pagination in the service so SALES scoping and status filtering cannot leak other rows through counts.

## State and write rules

Allowed transitions live in one pure service-side map (`from → allowed[]`), not in the database; invalid transitions return 409. The DB enum types constrain values but not transitions.

- `DRAFT → SUBMITTED` on submit: increment `submission_version`, insert a `PENDING` risk review, and enqueue `risk-review` with `jobId = risk-${applicationId}-${submissionVersion}`.
- `SUBMITTED → UNDER_REVIEW` on ADMIN assignment; sets `assigned_reviewer_id`.
- `UNDER_REVIEW → APPROVED | REJECTED | NEEDS_INFO` by the assigned reviewer only; set `decision` and `decision_reason`, and write `DECISION` audit. `NEEDS_INFO → DRAFT | SUBMITTED` after edits.
- Editable only in `DRAFT` and `NEEDS_INFO`.

Risk worker idempotency: the unique key `(application_id, submission_version)` plus the job id make each submission review once. The worker writes with a conditional update — `UPDATE risk_reviews SET status = 'COMPLETED', result = ..., completed_at = now() WHERE application_id = :id AND submission_version = :v AND status = 'PENDING'` — then inserts `RISK_RESULT` only if one row changed. A replayed job does nothing. A transient failure throws without writing; only after retries are exhausted does the row become `FAILED` with `error_message`.

## Security and sensitive data

- Passwords stored as hashes; JWT carries only `sub` and `role`; `is_active` is checked at login. Roles/policies enforced in one shared place, with 403 for forbidden objects even when the id does not exist.
- `contact_email` masked in list responses; full value only where policy allows.
- `shortcut:` contact details are plaintext Postgres columns with field-level encryption (or a vault) documented as required before real customer data; no real PII is used in this project.
- No secrets in git: `.env` is gitignored, `.env.example` holds placeholders only.

## Migrations and local workflow

- `DB_*` vars in `.env` load through `ConfigModule`; `TypeOrmModule.forRootAsync` and a separate `src/database/data-source.ts` share the same values.
- Entities live in `src/database/entities/`; the DataSource glob `src/**/*.entity{.ts,.js}` picks them up for CLI generation. No `forFeature` modules in Phase 0, so Nest does not register them at runtime yet (feature modules now add `TypeOrmModule.forFeature` and keep their `*.repository.ts` private; other modules depend on services only).
- `synchronize: false`, `autoLoadEntities: true`; TypeORM's `migrations` table tracks applied files under `src/database/migrations/`.
- `npm run migration:generate -- src/database/migrations/<Name>` then `npm run migration:run`; second run reports no pending migrations. The installed TypeORM CLI takes a positional path, not `-n`. Both the DataSource and `TypeOrmModule` set `uuidExtension: 'pgcrypto'` so generated IDs use built-in `gen_random_uuid()` without the `uuid-ossp` extension. If the TS CLI breaks under `nodenext`, run it against compiled `dist/database/data-source.js` after `npm run build` and document that command.
- Postgres runs via `docker compose up -d` from `docker-compose.yml` with a named data volume; seed users in a migration or seed script. No destructive down migrations during the take-home.

## Verification checklist

- [ ] Migration runs twice cleanly; tables, constraints and indexes match this document.
- [ ] SALES read/update of another user's application returns 403, including for a non-existent id.
- [ ] Invalid status transitions return 409; only assigned reviewers can decide.
- [ ] Replayed `risk-${applicationId}-${submissionVersion}` job produces one `COMPLETED` review and one `RISK_RESULT` row; resubmission creates a new review row.
- [ ] No secret, plaintext password or unmasked `contact_email` appears in logs, audit metadata or list responses.
