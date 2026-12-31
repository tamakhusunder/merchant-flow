# Phase 1 — authentication and authorization (step-by-step)

Goal: issue JWTs, authenticate every protected request, and keep the role/object policy in one shared place. No application endpoints yet — those are Phase 2.

Baseline verified in the repo today:

- Phase 0 is partly done: `ConfigModule`, TypeORM (`DB_*`), BullMQ (`REDIS_*`), `src/database/data-source.ts`, all four entities and the `InitialSchema` migration exist. The `users` table already has `email`, `password_hash`, `name`, `role`, `is_active`.
- `src/main.ts` still has no `ValidationPipe`, exception filter or Swagger.
- No `src/auth`, `src/users` or policy code exists.
- `npm run build` and `npm run lint` pass.
- `npm test` fails before running a test: `jest.config.ts` imports `pathsToModuleNameMapper` from `ts-jest@27`, which is CommonJS-only, while Jest is `30.5.2`. The uncommitted `package.json` downgraded `ts-jest` from `^29.4.0` to `^27.0.3` (and `@nestjs/mau` from `^0.2.6` to `^0.0.6`). Fix this before writing tests.
- The current shell runs Node `26.14.0`; `.nvmrc` says `22`. Decide and document the test runtime.
- `.env.example` still has `JWT_SECRET=TOPSECRET`; replace it with a non-secret placeholder and require a real local value.
- `dotenv` is imported by `data-source.ts` but is only present transitively; add it as a direct dependency.

Non-goals for this phase: refresh tokens, logout/revocation, password reset, MFA, user CRUD, rate limiting, a real identity provider, applications CRUD/decisions (Phase 2), the risk queue (Phase 3), audit rows (Phase 4).

## Decisions to confirm before coding

1. **Password hashing** — recommend `bcryptjs` (pure JS, no node-gyp, fine at cost 10). Native `bcrypt` is the conventional alternative; keep hashing behind `src/common/security/password.ts` so swapping is a one-file change.
2. **Admin decisions** — recommend "only the assigned reviewer can decide" for every role, so an ADMIN must assign themselves first. This matches the assignment wording ("Only the assigned REVIEWER may record a risk decision") and the architecture flow, but contradicts the role matrix's unconditional ADMIN "yes".
3. **Seed credentials** — recommend env-driven seeding (`SEED_*_PASSWORD`) with no usable passwords in git. Avoid a migration containing demo passwords because "committed credentials" is an automatic-fail condition.
4. **Test runtime** — recommend Node 24.9+ (the current shell is 26) with `ts-jest@^29.4` and Jest 30. Update `.nvmrc`/README only if the whole project commits to that runtime.

## Files touched

Modify: `package.json`, `src/main.ts`, `src/app.module.ts`, `src/database/entities/user.entity.ts`, `.env.example`, `README.md`, `jest.config.ts`, `test/jest-e2e.json`.

Add:

- `src/common/errors/api.exception.ts`, `src/common/filters/all-exceptions.filter.ts`, `src/common/security/password.ts`
- `src/config/env.validation.ts`
- `src/users/users.module.ts`, `src/users/users.service.ts`, `src/users/users.repository.ts`
- `src/auth/auth.module.ts`, `auth.controller.ts`, `auth.service.ts`, `dto/login.dto.ts`, `dto/login-response.dto.ts`, `interfaces/jwt-payload.interface.ts`, `interfaces/authenticated-user.interface.ts`, `strategies/jwt.strategy.ts`, `guards/jwt-auth.guard.ts`, `guards/roles.guard.ts`, `decorators/public.decorator.ts`, `decorators/roles.decorator.ts`, `decorators/current-user.decorator.ts`
- `src/authorization/application-policy.ts`, `application-policy.module.ts`
- `src/database/seeds/seed-demo-users.ts`
- Specs: `src/common/security/password.spec.ts`, `src/authorization/application-policy.spec.ts`, `src/auth/auth.service.spec.ts`, `src/auth/strategies/jwt.strategy.spec.ts`, `test/auth.e2e-spec.ts`, `test/setup-e2e.ts`

## Step 0 — Unblock the test runner and confirm the baseline

1. Restore `ts-jest` to `^29.4.0` (or the latest 29.x that supports Jest 30) in `package.json`; revert the unrelated `@nestjs/mau` downgrade. Run `npm install`.
2. Run `npm test -- --runInBand`. It must execute the existing `src/app.controller.spec.ts`. If the `@nestjs/testing` ESM error still appears, run on Node 24.9+ or configure ts-jest ESM; record the decision in `README.md`.
3. Run `npm run build` and `npm run lint` — both clean before adding auth code.
4. Confirm local infra: `.env` exists (gitignored), `docker compose up -d` gives healthy Postgres + Redis, and `npm run migration:run` is idempotent.
5. Leave `test/jest-e2e.json` without `moduleNameMapper` only if no path aliases are introduced. No aliases are planned in Phase 1.

## Step 1 — Dependencies and environment

1. Install `bcryptjs` (and `@types/bcryptjs` only if the package's own types are missing). Install `dotenv` directly.
2. Update `.env.example`:
   - `JWT_SECRET=replace-me-with-at-least-32-random-chars`
   - `JWT_EXPIRES_IN=1h`
   - `SEED_ADMIN_EMAIL`, `SEED_REVIEWER_EMAIL`, `SEED_SALES_EMAIL` (non-secret defaults)
   - `SEED_ADMIN_PASSWORD`, `SEED_REVIEWER_PASSWORD`, `SEED_SALES_PASSWORD` set to `replace-me`
3. In local `.env`, generate `JWT_SECRET` with `openssl rand -hex 32`; set seed passwords of 12+ characters. Never commit `.env`.
4. Add `src/config/env.validation.ts` and wire it as `ConfigModule.forRoot({ isGlobal: true, validate: validateEnv })`. Require `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `REDIS_HOST`, `REDIS_PORT`, `JWT_SECRET` (minimum 32 characters). Default `JWT_EXPIRES_IN=1h` and `PORT=4000`. Fail fast with the names of missing variables, never their values.
5. Strict validation means `npm start` fails until `.env` is configured; document that in the README.

## Step 2 — Users module

1. In `src/database/entities/user.entity.ts`, add `select: false` to `passwordHash` so it cannot leak through a normal query. No migration is needed — this is ORM-only.
2. Add `UsersRepository` with all TypeORM queries:
   - `findByEmailWithPassword(email)` — `addSelect('user.passwordHash')` explicitly, otherwise every login fails after step 1.
   - `findActiveById(id)` — returns the user or `null`.
3. Add `UsersService` delegating both methods to `UsersRepository`.
4. Add `UsersModule` importing `TypeOrmModule.forFeature([User])`, providing `UsersService` and `UsersRepository`, and exporting **only** `UsersService` so other modules never inject the repository. No user endpoints.

## Step 3 — Password hashing utility

1. Add `src/common/security/password.ts` with `hashPassword(plain, rounds)`, `verifyPassword(plain, hash)` and a fixed `DUMMY_HASH` for timing equalization.
2. Enforce password length 8–72 in the login DTO and in the seed script (bcrypt's 72-byte limit).
3. Never log a plaintext password or hash. Unit-test hash != plaintext, verify true/false, and malformed hash handling.

## Step 4 — Auth module

1. `LoginDto` (`class-validator` + Swagger):
   - `email`: `@IsEmail()`, `@MaxLength(255)`, `@Transform` to trim/lowercase.
   - `password`: `@IsString()`, `@MinLength(8)`, `@MaxLength(72)`.
2. `AuthService.login`:
   - Normalize the email and load the user with the password hash.
   - If no user, run `verifyPassword(password, DUMMY_HASH)` and then throw 401 `INVALID_CREDENTIALS`.
   - If the user is inactive or the password is wrong, throw the same generic 401 — no account enumeration.
   - Sign `{ sub: user.id, role: user.role }` with `JwtService.signAsync`; return `{ accessToken, tokenType: 'Bearer', expiresIn, user: { id, email, name, role } }`.
   - Never return `passwordHash`.
3. `AuthController`:
   - `POST /auth/login` — `@Public()`, `@HttpCode(200)`, Swagger annotations.
   - `GET /auth/me` — protected; returns the current user from `@CurrentUser()`. This gives e2e tests a protected route before Phase 2.
4. `AuthModule`:
   - `PassportModule`, `JwtModule.registerAsync` using `JWT_SECRET`/`JWT_EXPIRES_IN` from `ConfigService`.
   - Import `UsersModule`; provide `AuthService`, `JwtStrategy`.
   - Register `JwtAuthGuard` and `RolesGuard` as `APP_GUARD` in this order, so every route is protected by default.
5. `JwtStrategy`:
   - Extract the bearer token, verify the signature and expiry.
   - `validate(payload)`: reject malformed `sub`/`role`; load the user by id; reject missing/inactive users; reject when `payload.role` does not match the DB role (stale or tampered role); return `{ sub, role, email, name }` from the DB.
6. `JwtAuthGuard`:
   - Bypass when `@Public()` metadata is present; otherwise delegate to `AuthGuard('jwt')`.
   - Mark `GET /` and `POST /auth/login` as `@Public()`.
7. `RolesGuard`:
   - Read `@Roles(...)` metadata with `Reflector`; allow when absent; 403 `FORBIDDEN` when the role is not listed.
8. Add `@CurrentUser()` and `AuthenticatedUser` for typed request access.

## Step 5 — Shared authorization policy

1. Add `ApplicationPolicy` as a pure, injectable class with no database dependency:
   - `Actor { sub, role }`
   - `ApplicationOwnership { createdById, assignedReviewerId }`
   - `canListAll`, `canCreate`, `canRead`, `canUpdate`, `canAssign`, `canDecide`, plus `assertCan*` helpers that throw 403 `FORBIDDEN`.
2. Matrix to implement:

   | action | ADMIN | REVIEWER | SALES |
   | --- | --- | --- | --- |
   | list all | yes | yes | no — always filter by owner |
   | create | yes | no | yes |
   | read | any | any | own only |
   | update | any | no | own only |
   | assign | yes | no | no |
   | decide | assigned only | assigned only | no |

   "Assigned only" means `assignedReviewerId === actor.sub`, including for ADMIN. Confirm decision 2 above.
3. Unit-test every cell, including `assignedReviewerId = null` and the thrown 403s.
4. Phase 2 handoff — the policy is only real if the queries enforce it:
   - The current entity exposes `createdBy`/`assignedReviewer` relations but no scalar `createdById`/`assignedReviewerId`. Add `@RelationId` or explicit FK columns in Phase 2 so the policy can read ownership without extra joins.
   - SALES read/update must query scoped by `created_by = sub`; a miss returns 403, not 404, even for a nonexistent id.
   - Decide must query scoped by `assigned_reviewer_id = sub`; a miss returns 403 for any non-assigned actor.
   - Controllers never inline role checks; they call the policy.

## Step 6 — HTTP plumbing (close the Phase 0 gaps)

1. `src/main.ts`:
   - `app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))`.
   - `app.useGlobalFilters(new AllExceptionsFilter())`.
   - Swagger: `DocumentBuilder` with title `Merchant Flow`, description, version, `.addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'bearer')`; setup at `docs` with `persistAuthorization: true`.
2. `AllExceptionsFilter`:
   - Always respond `{ statusCode, message, errorCode }`.
   - Map `ApiException`/`HttpException` to their status and code; everything else to 500 with a generic message.
   - Log method, path and status only — never request bodies or `Authorization` headers.
3. `ApiException` carries an explicit `errorCode` (`INVALID_CREDENTIALS`, `UNAUTHORIZED`, `FORBIDDEN`, `VALIDATION_ERROR`, `NOT_FOUND`).
4. Swagger annotations: `@ApiTags('auth')`, `@ApiBearerAuth('bearer')` on protected controllers, `@ApiProperty` on DTOs, `@ApiOkResponse`/`@ApiUnauthorizedResponse` on login.
5. Verify `GET /` stays public and returns `{ "data": "Hello World!" }` (global `TransformResponseInterceptor` envelope), `/docs` renders, and an invalid login body returns 400 in the standard error shape `{ statusCode, message, errorCode }`.

## Step 7 — Seed the three demo users

1. Add `src/database/seeds/seed-demo-users.ts`:
   - Initialize `AppDataSource`; require the three `SEED_*_PASSWORD` values (12–72 chars) and exit non-zero with a clear message if missing.
   - Default emails: `admin@merchant-flow.local`, `reviewer@merchant-flow.local`, `sales@merchant-flow.local` — these are identifiers, not secrets.
   - Hash with `bcryptjs` at cost 10; upsert by `email` (`repository.upsert(users, ['email'])`) setting name, role, `isActive = true` and the hash.
   - Log only email and role; destroy the DataSource in `finally`.
2. Add `"seed": "npm run build && node dist/database/seeds/seed-demo-users"` to `package.json`. Running against compiled JS avoids the `nodenext`/`ts-node` friction the migrations already have; document the command.
3. Run it twice — three rows, no duplicates. Confirm `password_hash` starts with `$2` and no plaintext password exists in the DB or git.
4. README: seed command, demo emails, where passwords come from, and the "no committed credentials" rule.

## Step 8 — Tests

Unit:

- `password.spec.ts` — hashing/verification, malformed hash.
- `application-policy.spec.ts` — full matrix and 403 assertions.
- `auth.service.spec.ts` — valid login returns a token and no hash; unknown email, wrong password and inactive user all return the same 401; missing `passwordHash` selection fails loudly.
- `jwt.strategy.spec.ts` — valid payload, inactive/missing user, role mismatch, malformed payload.

E2E (`test/auth.e2e-spec.ts`):

- Use a dedicated `merchant_flow_test` database; `test/setup-e2e.ts` sets `NODE_ENV=test`, `JWT_SECRET`, DB/Redis values before `AppModule` is imported, runs migrations and seeds test users.
- Boot with `Test.createTestingModule({ imports: [AppModule] })`, `app.init()`, and supertest.
- Login success for all three roles; decode the token and assert `sub`/`role`.
- Wrong password, unknown email and inactive user: 401 with an identical body.
- `GET /auth/me`: no token 401; valid token 200; token signed with the wrong secret 401; expired token 401; correctly signed token with a tampered role 401 (the DB role check rejects it).
- `GET /` public 200.
- Note explicitly: the HTTP-level object-level bypass tests (SALES cross-user read/update, non-assigned reviewer decision) **cannot run in Phase 1** because application endpoints do not exist yet. Phase 1 proves the policy by unit test; Phase 2 adds the e2e proof. Update the Phase 1 exit checklist accordingly.
- `AppModule` opens a BullMQ connection; keep Redis up for e2e or document the prerequisite.

## Step 9 — Phase 1 exit checklist

- [ ] `npm run build`, `npm run lint`, `npm test` pass on the chosen Node version.
- [ ] `npm run migration:run` is idempotent; no new migration is required for Phase 1.
- [ ] `npm run seed` creates exactly three users with hashed passwords and no plaintext credentials in git.
- [ ] `POST /auth/login` returns a signed JWT for each role and never returns a password/hash.
- [ ] Protected routes return 401 without a token and 200 with a valid token.
- [ ] Wrong-secret, expired and role-tampered tokens return 401.
- [ ] Unknown email, wrong password and inactive account return the same 401 body.
- [ ] `/docs` renders; the Authorize button works against `/auth/me`.
- [ ] Policy unit tests cover every matrix cell.
- [ ] `.env` is ignored; `.env.example` has placeholders only; `git grep` finds no real secret.
- [ ] README records the test-runtime decision, JWT secret setup, seed instructions, and the deferred Phase 2 object-level e2e tests.

## Risks and shortcuts

- **Test runner first.** The `ts-jest@27`/Jest 30 mismatch is the current blocker; fixing it is step 0, not an afterthought.
- **Node 22 vs 26.** `.nvmrc` is stale relative to the shell. Align it or document the local test runtime.
- **Strict env validation** can break CI or a reviewer's first run; the README must list the required variables.
- **`select: false` on `passwordHash`** silently breaks login unless the login query explicitly selects it.
- **Global guards** require `@Public()` on `GET /` and `/auth/login`; missing metadata turns the demo route into a 401.
- **403-vs-404** depends on scoped queries in Phase 2; the policy alone cannot enforce it.
- **Seed upsert** resets passwords on every run; that is intentional for demo data, but document it.
- **bcrypt cost** — use 10 locally; drop to 4 in test seeds so e2e logins stay fast.
- **`JWT_EXPIRES_IN` typing** in `@nestjs/jwt` may need a `SignOptions['expiresIn']` cast.
- **Unrelated churn** — revert the `@nestjs/mau` downgrade; do not mix it into this phase.
- **Time** — about 1.5–2 hours including the test-runner fix; closer to 1 hour if Phase 0's test baseline is already green.
