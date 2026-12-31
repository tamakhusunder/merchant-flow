# Merchant Flow — Feature Development Guide

This guide explains how to add a new feature to Merchant Flow. It is written in simple language. Follow the same shape as the current code.

## 1. Current feature map

| Area | Module | What it does |
| --- | --- | --- |
| Login | `src/auth` | Email and password login. Issues JWT tokens. Checks active users. |
| Authorization | `src/auth`, `src/authorization` | Guards routes by role. Checks object-level access in one shared policy. |
| Applications | `src/applications` | Create, read, update, list, assign, and decide merchant applications. |
| Risk review | `src/risk` | Enqueues BullMQ jobs. Runs the stub risk provider. Stores risk results. |
| Audit log | `src/database/entities/audit-log.entity.ts` | Table exists. Only `RISK_RESULT` entries are written today. |
| Users | `src/users` | Looks up users for login, token checks, and reviewer assignment. |
| Database | `src/database` | Entities, migrations, and demo-user seeds. |
| Shared code | `src/common` | Response envelope, error filter, password hashing, Swagger helpers. |

## 2. Architecture rules

The app is one NestJS service. Keep modules small and clear.

Layers:

1. **Controller** — reads HTTP input, checks role guards, calls the service. Keep it thin.
2. **Service** — holds business rules. Throws clear errors. Uses the policy class for access rules.
3. **Repository** — owns database queries, locks, and transactions. Do not call one module's repository from another module.
4. **Entity** — maps a table with TypeORM.
5. **DTO** — defines and validates request input.

Important rules:

- One shared policy for object access. Do not copy permission checks into many controllers.
- Return `403` for forbidden objects, even when the ID does not exist. This hides whether an ID is real.
- Bad status changes return `409`.
- Bad input returns `400`.
- All success responses use `{ data: ... }`.
- All error responses use `{ statusCode, message, errorCode }`.
- Do not put secrets in logs. The error filter logs only method, URL, and status.
- Do not add a dependency when existing code or standard tools already solve the problem.

## 3. Step-by-step: add a new endpoint

Follow these steps in order.

### Step 1: Write the rule first

Write down:

- Who can call this endpoint?
- Which objects can they touch?
- What inputs are valid?
- Which status changes are allowed?
- What should happen on failure?

If the action changes an application, check the status map in `src/applications/application-status.transitions.ts`.

If the action is role or object based, add a method to `src/authorization/application-policy.ts`. Keep it a pure rule with no database or HTTP code.

### Step 2: Add or update the data model

- Edit the entity in `src/database/entities/`.
- Add a migration in `src/database/migrations/`. Never edit an old migration that has already run in shared environments.
- Keep column names in snake_case and entity fields in camelCase.
- Add indexes for fields you filter or sort by often.
- Add database checks only where the rule must always hold.

Do not run migrations yourself unless the user asks. Give the user the exact command:

```bash
npm run migration:run
```

### Step 3: Define the request and response shapes

- Add DTOs under the module's `dto/` folder.
- Use `class-validator` decorators on every input.
- Trim text fields with `@Transform` when needed.
- Keep unknown fields rejected. Global validation already does this.
- Add a response DTO and a mapper so database fields do not leak by accident.

Example sketch for an endpoint that does not exist yet:

```ts
export class CancelApplicationDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
```

### Step 4: Add repository methods

Put database work in the module's repository.

- Use `findOne` with relations explicitly.
- Use transactions for multi-step writes.
- Lock rows with `pessimistic_write` before checking and changing status. Follow `ApplicationsRepository.mutateLocked`.
- Scope queries by owner when a role should see only its own rows.
- Return `null` for missing rows. Let the service decide between `403` and `404`.

### Step 5: Put the business rule in the service

The service should:

1. Build the actor from the token user.
2. Call the policy check.
3. Load the row.
4. Check status and edit rules.
5. Apply the change in a repository transaction.
6. Trigger side effects after the transaction commits, such as queue jobs.
7. Return the mapped response.

Use existing exceptions so the error filter keeps one response shape:

- `BadRequestException` for bad input or invalid target user.
- `ForbiddenException` for role or object denial.
- `NotFoundException` for a missing resource when hiding it is not needed.
- `ConflictException` for invalid status changes.

### Step 6: Add the controller route

- Put auth guards at controller level: `JwtAuthGuard` and `RolesGuard`.
- Add `@Roles(...)` for the allowed roles.
- Use `ParseUUIDPipe` for UUID path params.
- Add Swagger decorators and shared response decorators.
- Return plain data. The interceptor adds the `{ data }` wrapper.

```ts
@Post(':id/cancel')
@Roles(UserRole.ADMIN, UserRole.SALES)
@ApiSuccessResponse(ApplicationResponseDto, {
  status: 200,
  description: 'Application cancelled',
})
cancel(
  @CurrentUser() actor: AuthenticatedUser,
  @Param('id', ParseUUIDPipe) id: string,
  @Body() dto: CancelApplicationDto,
): Promise<ApplicationResponseDto> {
  return this.applicationsService.cancel(actor, id, dto);
}
```

### Step 7: Wire the module

- Register new controllers, services, and repositories in the module file.
- Export a service only when another module needs it.
- Never import another module's repository directly.

### Step 8: Audit and sensitive data

- Add an audit entry for important state changes.
- Audit entries must be append-only. Do not add update or delete routes.
- Store only small non-sensitive details, such as old and new status.
- Never log passwords, tokens, secrets, or full contact details.
- Note any new personal fields in the PRD and plan masking or encryption.

Current gap: the audit table exists and risk results write an audit row. Creation, assignment, and decision audit rows are still required by the PRD but are not implemented yet.

### Step 9: Add tests

Add at least one small check for every new rule.

- Pure rule: unit test beside the code, such as `application-policy.spec.ts`.
- Repository transaction or lock: unit test with a mocked manager.
- HTTP flow and permissions: e2e test in `test/`.
- Include at least one forbidden attempt for any new object-level rule.

Test names should say the rule in plain words:

```ts
it('forbids SALES from reading another user application', async () => {
  // ...
});
```

### Step 10: Update docs

Update these files when behavior changes:

- `doc/API.md` for routes, inputs, outputs, and errors.
- `doc/PRD.md` for product rules and scope.
- `README.md` for setup, commands, or trade-offs.

## 4. Async feature rules

Use BullMQ only for work that should not block the HTTP request.

For a new job:

1. Save the database state in the request transaction.
2. Add the job after the transaction commits.
3. Use a deterministic job ID so retries and duplicates are safe.
4. Make the worker update conditional on current state, such as `WHERE status = 'PENDING'`.
5. Set retry count and backoff.
6. Store a safe error message after the last failed try.
7. Make replay a no-op. Do not write duplicate state or audit rows.

Known risk: there is no outbox or reconciler. If Redis is down after commit, the job can be lost. For critical work, add an outbox or reconciler first.

## 5. Common commands

```bash
# Build and typecheck
npm run build

# Lint
npm run lint

# Format staged source files
npm run format

# Start local services
docker compose up -d

# Start app in watch mode
npm run start:dev

# Run tests
npm test
npm run test:e2e

# Create a migration without running it
npm run migration:create -- src/database/migrations/Name
```

Use Node `26.15.1` as pinned in `.nvmrc`. Older Node 22 builds have an ESM test loader failure.

## 6. Security checklist

Check every item before you call a feature done.

- Route has `JwtAuthGuard` unless it is meant to be public.
- Route has `@Roles(...)` where a role limit is needed.
- Object-level rule is in `ApplicationPolicy`, not only in the controller.
- Forbidden access returns `403` and does not leak whether the ID exists.
- Input DTO validates type, length, format, and allowed values.
- Unknown fields are rejected.
- Status changes use the shared transition map.
- Multi-step writes use a transaction.
- Race-prone status writes lock the row first.
- Response has no password hash, token, or secret.
- Logs have no password, token, or secret.
- New personal data is documented and masked where needed.
- New important action writes an audit entry.
- Tests cover happy path, bad input, forbidden role, and forbidden object access.

## 7. Current gaps to keep in mind

- Creation, assignment, and decision audit entries are not implemented yet.
- Contact email masking in list responses is not implemented yet.
- Risk status is not returned by application API responses.
- Risk provider is a stub with no real network call.
- Static demo users replace a real user management system.
- Field-level encryption is documented but not implemented.
- No outbox or reconciler protects risk jobs during Redis outages.
