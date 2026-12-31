# Merchant Flow — API Guide

This guide explains how to call the Merchant Flow API. It uses simple terms and real request and response shapes.

## 1. Basics

- **Base URL:** `http://localhost:4000` by default. Set `PORT` to change it.
- **Swagger UI:** `http://localhost:4000/docs`
- **Format:** JSON for requests and responses.
- **Protected routes:** Send the login token in this header:

```http
Authorization: Bearer <accessToken>
```

- All timestamps are ISO 8601 UTC strings.
- All IDs are UUIDs.

## 2. Response format

Every successful response wraps its payload in `data`:

```json
{
  "data": {
    "id": "53088cc9-4e37-4cd2-86eb-06356fb5a149"
  }
}
```

Error responses have this shape:

```json
{
  "statusCode": 403,
  "message": "Forbidden",
  "errorCode": "FORBIDDEN"
}
```

`message` can be a string or an array of validation messages.

Common error codes:

| HTTP status | errorCode | Meaning |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | Bad input or missing required field. |
| 401 | `UNAUTHORIZED` | Token missing, invalid, or expired. |
| 401 | `INVALID_CREDENTIALS` | Wrong email or password at login. |
| 403 | `FORBIDDEN` | User role or object access is not allowed. |
| 404 | `NOT_FOUND` | Resource does not exist (or is hidden from this user). |
| 409 | `CONFLICT` | Status change is not allowed, or application is not editable. |
| 500 | `INTERNAL_SERVER_ERROR` | Unexpected server error. |

Unknown request fields are rejected with `400`.

## 3. Roles and access rules

Roles: `ADMIN`, `REVIEWER`, `SALES`.

| Action | ADMIN | REVIEWER | SALES |
| --- | --- | --- | --- |
| List applications | All | All | Own only |
| Read one application | Any | Any | Own only |
| Create application | Yes | No | Yes |
| Update application | Any | No | Own only |
| Assign reviewer | Yes | No | No |
| Record decision | Assigned only | Assigned only | No |

Notes:

- A SALES user gets `403` for another user's application, even by real ID.
- A non-assigned user gets `403` when trying to decide.
- An application is editable only in `DRAFT` or `NEEDS_INFO`.
- Only a `SUBMITTED` application can be assigned. Assigning moves it to `UNDER_REVIEW`.
- A decision can be recorded only from `UNDER_REVIEW`.

## 4. Public routes

### `GET /`

Health-style check. Returns a fixed greeting.

```json
{
  "data": "Hello World!"
}
```

### `POST /auth/login`

Log in with email and password. Returns a JWT token.

Request:

```json
{
  "email": "sales@test.com",
  "password": "your-local-password"
}
```

Rules:

- Email is trimmed and lowercased.
- Password is 8 to 72 characters.
- Inactive users cannot log in.

Success (`200`):

```json
{
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIs...",
    "tokenType": "Bearer",
    "expiresIn": "1h",
    "user": {
      "id": "53088cc9-4e37-4cd2-86eb-06356fb5a149",
      "email": "sales@test.com",
      "name": "Sales Demo",
      "role": "SALES"
    }
  }
}
```

Errors:

- `400` for bad input.
- `401 INVALID_CREDENTIALS` for wrong email or password, or inactive user.

## 5. Protected auth route

### `GET /auth/me`

Returns the current user from the token.

Success (`200`):

```json
{
  "data": {
    "sub": "53088cc9-4e37-4cd2-86eb-06356fb5a149",
    "role": "SALES",
    "email": "sales@test.com",
    "name": "Sales Demo"
  }
}
```

Errors: `401` if token is missing, invalid, expired, or no longer matches an active user and role.

## 6. Applications

All routes below need a bearer token.

### `POST /applications`

Create a new application in `DRAFT` status. Roles: `ADMIN`, `SALES`.

Request:

```json
{
  "businessName": "Acme Corporation",
  "registrationNumber": "REG-2026-0001",
  "contactEmail": "contact@acme.example.com"
}
```

Field rules:

- `businessName`: 1 to 255 characters, trimmed.
- `registrationNumber`: 1 to 255 characters, trimmed.
- `contactEmail`: valid email, up to 255 characters, trimmed and lowercased.

Success (`201`):

```json
{
  "data": {
    "id": "53088cc9-4e37-4cd2-86eb-06356fb5a149",
    "businessName": "Acme Corporation",
    "registrationNumber": "REG-2026-0001",
    "contactEmail": "contact@acme.example.com",
    "status": "DRAFT",
    "decision": null,
    "decisionReason": null,
    "submissionVersion": 0,
    "createdById": "53088cc9-4e37-4cd2-86eb-06356fb5a149",
    "assignedReviewerId": null,
    "createdAt": "2026-12-29T10:00:00.000Z",
    "updatedAt": "2026-12-29T10:00:00.000Z"
  }
}
```

Errors: `400` bad input, `401` no valid token, `403` role not allowed.

### `GET /applications`

List applications. Roles: `ADMIN`, `REVIEWER`, `SALES`.

Query parameters:

| Name | Type | Default | Rules |
| --- | --- | --- | --- |
| `status` | string | none | One of `DRAFT`, `SUBMITTED`, `UNDER_REVIEW`, `NEEDS_INFO`, `APPROVED`, `REJECTED` |
| `page` | integer | `1` | Minimum `1` |
| `limit` | integer | `20` | Minimum `1`, maximum `100` |

SALES users see only applications they created. Filtering happens before pagination.

Example: `GET /applications?status=SUBMITTED&page=1&limit=20`

Success (`200`):

```json
{
  "data": {
    "items": [
      {
        "id": "53088cc9-4e37-4cd2-86eb-06356fb5a149",
        "businessName": "Acme Corporation",
        "registrationNumber": "REG-2026-0001",
        "contactEmail": "contact@acme.example.com",
        "status": "SUBMITTED",
        "decision": null,
        "decisionReason": null,
        "submissionVersion": 1,
        "createdById": "53088cc9-4e37-4cd2-86eb-06356fb5a149",
        "assignedReviewerId": null,
        "createdAt": "2026-12-29T10:00:00.000Z",
        "updatedAt": "2026-12-29T10:05:00.000Z"
      }
    ],
    "total": 1,
    "page": 1,
    "limit": 20
  }
}
```

Errors: `400` bad query, `401` no valid token.

### `GET /applications/:id`

Read one application. Roles: `ADMIN`, `REVIEWER`, `SALES`.

- SALES can read only their own application.
- ADMIN and REVIEWER can read any application.
- `id` must be a valid UUID.

Success (`200`): same single application shape as create.

Errors:

- `400` invalid UUID.
- `401` no valid token.
- `403` SALES user asking for another user's application (also returned when the ID does not exist).
- `404` ADMIN or REVIEWER asks for a missing ID.

### `PATCH /applications/:id`

Update an editable application. Roles: `ADMIN`, `SALES`.

Request (send at least one field):

```json
{
  "businessName": "Acme Corp Ltd",
  "registrationNumber": "REG-2026-0002",
  "contactEmail": "billing@acme.example.com",
  "status": "SUBMITTED"
}
```

Rules:

- Application must be in `DRAFT` or `NEEDS_INFO`.
- `status` accepts only `SUBMITTED` or `DRAFT`.
- In `DRAFT`, `status: "SUBMITTED"` moves the application to `SUBMITTED`.
- In `NEEDS_INFO`, `status: "DRAFT"` reopens the application for edits.
- Each move to `SUBMITTED` increases `submissionVersion` and starts a new background risk review.
- If the queue is down, the update still succeeds. The risk review is marked `FAILED` best effort.
- Empty body or bad input returns `400`.
- Wrong status change or non-editable status returns `409`.
- SALES user updating another user's application gets `403`.

Success (`200`): updated application shape.

### `POST /applications/:id/assign`

Assign an active `REVIEWER` or `ADMIN` to a submitted application. Role: `ADMIN`.

Request:

```json
{
  "reviewerId": "53088cc9-4e37-4cd2-86eb-06356fb5a149"
}
```

Rules:

- Application must be in `SUBMITTED` status. Assigning moves it to `UNDER_REVIEW`.
- Target user must exist, be active, and have role `REVIEWER` or `ADMIN`.

Success (`201`): updated application shape with `assignedReviewerId` set.

Errors:

- `400` invalid UUID or target user role is not allowed.
- `401` no valid token.
- `403` caller is not ADMIN.
- `404` application or reviewer not found.
- `409` application is not `SUBMITTED`.

### `POST /applications/:id/decision`

Record a decision on an assigned application. Roles: `ADMIN`, `REVIEWER`.

Request:

```json
{
  "decision": "REJECTED",
  "decisionReason": "Registration number could not be verified"
}
```

Rules:

- Caller must be the assigned reviewer (applies to ADMIN too).
- Application must be in `UNDER_REVIEW`.
- `decision` is one of `APPROVED`, `REJECTED`, `NEEDS_INFO`.
- `decisionReason` is required for `REJECTED` and `NEEDS_INFO`. It is optional for `APPROVED`.
- Maximum reason length is 2000 characters.
- `APPROVED` and `REJECTED` are final. `NEEDS_INFO` moves to `NEEDS_INFO` so sales can edit and resubmit.

Success (`201`): updated application shape.

Errors:

- `400` invalid input or missing reason for reject or request-info.
- `401` no valid token.
- `403` caller is not the assigned reviewer, or ID is unknown.
- `409` application is not in `UNDER_REVIEW`.

## 7. Status flow

```text
DRAFT
  |  PATCH status=SUBMITTED
  v
SUBMITTED
  |  POST /assign
  v
UNDER_REVIEW
  |-- decision=APPROVED  --> APPROVED (final)
  |-- decision=REJECTED  --> REJECTED (final)
  |-- decision=NEEDS_INFO --> NEEDS_INFO
                               |  PATCH status=DRAFT    --> DRAFT
                               |  PATCH status=SUBMITTED --> SUBMITTED
```

Any other status jump returns `409`.

## 8. Background risk review

- Submitting an application creates a `PENDING` risk review row.
- A BullMQ job is added after the database change is saved.
- The worker stores `PASSED` or `FLAGGED` and marks the review `COMPLETED`.
- Retries: 3 attempts with increasing delay starting at 5 seconds.
- After the last failure, the review is marked `FAILED` with a safe error message.
- Risk status is not yet shown in application API responses.
