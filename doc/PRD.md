# Merchant Flow — Product Requirements Document (PRD)

## 1. What this product is

Merchant Flow is a backend service for a payments company. It helps staff collect merchant applications, check them, and approve or reject them.

Today the system is an API only. Staff use it through API calls or the Swagger page at `/docs`. There is no web or mobile user interface yet.

## 2. Problem it solves

Merchant onboarding is often messy. Applications live in spreadsheets and email. It is hard to know who owns an application, who is reviewing it, and what happened last.

Merchant Flow fixes this by giving one place to:

- Store merchant applications.
- Track each application from draft to final decision.
- Run an automatic risk check in the background.
- Keep a record of important actions.
- Make sure users only see and change what they are allowed to.

## 3. Who uses it

The system has three staff roles.

| Role | What they do |
| --- | --- |
| **SALES** | Create applications and update their own applications. Cannot approve or reject. |
| **REVIEWER** | Read all applications. Approve, reject, or ask for more info, but only on applications assigned to them. |
| **ADMIN** | Full operational access. Can create, update, assign, and decide on assigned applications. |

There are no public or merchant-facing users in this version.

## 4. Goals

1. Staff can log in safely and get a token.
2. SALES can create and manage their own merchant applications.
3. REVIEWER can review applications assigned to them and record a decision.
4. Every application follows a clear status flow. Invalid jumps are blocked.
5. Submitting an application starts an automatic risk check in the background.
6. The system never shows or changes an application for someone who is not allowed to access it.
7. Important actions are written to an audit log.
8. Passwords, tokens, and secrets never appear in logs or API responses.

## 5. Core features

### 5.1 Login and access control

- Staff log in with email and password.
- A successful login returns a signed JWT token.
- Protected routes require a valid token.
- Each request checks both the user's role and the specific application.
- A forbidden request returns `403`, even if the application ID does not exist. This avoids leaking whether an ID is real.

Object-level rules:

- SALES users can read and update only applications they created.
- SALES users cannot approve, reject, or request more info.
- Only the assigned REVIEWER (or assigned ADMIN) can record a decision.
- Only ADMIN can assign an application.

### 5.2 Merchant application lifecycle

A merchant application holds:

- Business name
- Business registration number
- Contact email
- Current status
- Decision and decision reason
- Assigned reviewer
- Who created it
- Timestamps
- Submission version

Main statuses:

`DRAFT -> SUBMITTED -> UNDER_REVIEW -> APPROVED | REJECTED`

`NEEDS_INFO` can be set from `UNDER_REVIEW`. After the merchant provides more info, the application can go back to `DRAFT` or `SUBMITTED`.

Rules:

- An application can be edited only in `DRAFT` or `NEEDS_INFO`.
- Only `SUBMITTED` applications can be assigned to a reviewer.
- Assigning moves the application to `UNDER_REVIEW`.
- `APPROVED` and `REJECTED` are final.
- Any invalid status change returns `409`.

Available API actions:

- Create an application.
- Read one application by ID.
- Update an editable application.
- List applications with status filter and pagination.
  - SALES users see only their own applications.
- Assign an application to a reviewer (ADMIN only).
- Record a decision: approve, reject, or request info.

### 5.3 Automatic risk review

- Submitting an application creates a `PENDING` risk review row.
- After the database change is saved, a background job is added to a BullMQ queue.
- The worker runs a risk provider and stores a result of `PASSED` or `FLAGGED`.
- Failures are retried up to 3 times with increasing delay.
- After the last failed try, the review is marked `FAILED` with a safe error message.
- Duplicate or replayed jobs must not create a second result or a second audit entry.
- If the queue cannot be reached, the submission still succeeds. The review is marked `FAILED` on a best-effort basis.

The current risk provider is a stub. It decides the result from the application ID and makes no outside network call.

### 5.4 Audit trail

- Important actions must be added to an append-only audit log.
- Required actions: application created, application assigned, decision made, and risk result received.
- Audit entries contain the actor, action, application, time, and small non-sensitive details.
- There are no update or delete endpoints for audit entries.
- Current state: only risk results write an audit entry. Creation, assignment, and decision audit entries are still missing.

## 6. Non-functional requirements

- **Security:** Passwords are hashed with bcrypt. JWT secrets must be at least 32 characters. Do not log passwords, tokens, or raw secrets.
- **Validation:** All input is validated. Unknown fields are rejected.
- **Errors:** API errors use one consistent shape with status code, message, and error code.
- **Data safety:** Writes that must stay in sync, such as application submit plus risk review creation, run in one database transaction.
- **Documentation:** Swagger is available at `/docs` with bearer authentication support.
- **Local setup:** PostgreSQL and Redis run with Docker Compose.
- **Testing:** Unit tests cover status rules, authorization policy, and risk worker logic. Integration tests cover auth, lifecycle, risk flow, and access-control bypass attempts.

## 7. Sensitive data handling

- Contact email is the only personal contact field stored today.
- The system must never store real card data.
- Owner contact details and processing details should be encrypted at field level before handling real customer data.
- Field-level encryption is documented but not implemented in this version. Data is stored as plain columns in PostgreSQL.
- Contact email must be masked in list responses before real customer data is handled. This masking is not implemented yet.

## 8. Out of scope for this version

- Web or mobile user interface
- Merchant self-service signup
- Real third-party KYB or risk provider
- Webhook callbacks with signature checks
- MongoDB audit storage
- Real staff onboarding and user management
- Field-level encryption at rest
- Transactional outbox or reconciler for queue outages

## 9. Success measures

- A SALES user cannot read or update another user's application by ID.
- A non-assigned reviewer cannot record a decision.
- Every valid lifecycle change works. Every invalid one returns `409`.
- Submitting an application creates exactly one risk review and one job.
- Replaying a job does not change state or add duplicate audit rows.
- No secret appears in code, logs, or API responses.
- Build, lint, unit tests, and integration tests pass.

## 10. Known gaps and future work

- Replace the stub risk provider with a real provider that has timeouts and retry rules.
- Add a transactional outbox or reconciler so no risk job is lost when Redis is down.
- Replace static demo users with real user management or an identity provider.
- Add audit entries for application creation, assignment, and decision.
- Add masking for contact email in list responses.
- Add field-level encryption for contact and processing data.
- Expose risk review status in application API responses.
- Add a user interface for sales and review staff.
