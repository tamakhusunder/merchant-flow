<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Environment configuration

Copy the example file and fill in real local values:

```bash
$ cp .env.example .env   # never commit .env
```

`ConfigModule` validates the environment at boot (`src/config/env.validation.ts`). Required
variables: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `REDIS_HOST`,
`REDIS_PORT` and `JWT_SECRET`. `JWT_SECRET` must be at least 32 characters; generate one with:

```bash
$ openssl rand -hex 32
```

`JWT_EXPIRES_IN` defaults to `1h` and `PORT` to `4000`. The app refuses to start when a
required variable is missing or invalid, and the error names the variable without printing
its value. The `SEED_*_EMAIL` / `SEED_*_PASSWORD` values are local inputs for the demo-user
seed script; `.env.example` contains placeholders only and real credentials are never
committed.

## Local infrastructure

Postgres and Redis run via Docker Compose. With `.env` configured, start the services:

```bash
$ docker compose up -d
$ docker compose ps      # both services should report "healthy"
```

Database migrations:

```bash
$ npm run migration:run
```

Seeding demo users:

```bash
$ npm run seed
```

This builds the app and runs `src/database/seeds/seed-demo-users.ts`. It creates (or resets, on re-run) three demo users:

| email               | role     | password source          |
| ------------------- | -------- | ------------------------ |
| `admin@test.com`    | ADMIN    | `SEED_ADMIN_PASSWORD`    |
| `reviewer@test.com` | REVIEWER | `SEED_REVIEWER_PASSWORD` |
| `sales@test.com`    | SALES    | `SEED_SALES_PASSWORD`    |

The seed reads `SEED_*_EMAIL` and `SEED_*_PASSWORD` from `.env` (emails are
identifiers, not secrets; passwords are 12–72 chars each, hashed with bcryptjs
at cost 10) and upserts by `email`, so running it twice produces exactly three
rows with no duplicates. Emails and passwords must be set locally and are never
committed. `.env.example` contains `replace-me` placeholders only, and `.env` is
gitignored — there are no committed credentials in this repo.

A second set of demo users is seeded by `npm run seed:2` (`src/database/seeds/seed-demo-users-2.ts`):

| email                | role     | password source            |
| -------------------- | -------- | -------------------------- |
| `admin2@test.com`    | ADMIN    | `SEED_ADMIN_PASSWORD_2`    |
| `reviewer2@test.com` | REVIEWER | `SEED_REVIEWER_PASSWORD_2` |
| `sales2@test.com`    | SALES    | `SEED_SALES_PASSWORD_2`    |

It reads the `_2` env vars and upserts by `email` the same way.

Unit and e2e tests run on **Node 26.14.0** (see `.nvmrc`). Node 22.22.1 with the Nest 12
ESM packages and `ts-jest` fails with `Must use import to load ES Module`, so the pinned
runtime was moved to Node 26 and `ts-jest` upgraded to v29 (Jest 30 compatible). The
`--experimental-vm-modules` flag in the test scripts is required for the ESM `@nestjs/*`
packages.

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Asynchronous risk review (Phase 3)

Submitting an application increments `submissionVersion` and inserts a `PENDING` `risk_reviews` row in the same database transaction. After the transaction commits, one BullMQ job is added to the `risk-review` queue with deterministic job id `risk-${applicationId}-${submissionVersion}` and payload `{ applicationId, submissionVersion }`.

- **Stub provider only:** `StubRiskProvider` (injected via the `RISK_PROVIDER` token) derives `PASSED` or `FLAGGED` deterministically from the application UUID. It makes no network call and adds no PII to the result. Replace it with a real provider that has timeouts and retry classification when a provider contract exists.
- **Queue retries and retention:** jobs use `attempts: 3`, exponential backoff starting at 5 seconds, and keep the last 1000 completed and failed jobs. Earlier failures leave the row `PENDING`; the final failed attempt marks it `FAILED` with a sanitized error message and writes no audit row. A `PENDING -> COMPLETED` update writes exactly one `RISK_RESULT` audit row in the same transaction as the result.
- **Idempotency:** the conditional `WHERE status = 'PENDING'` update plus the unique `(application_id, submission_version)` constraint provide replay safety; BullMQ job-id deduplication only covers retained jobs.
- **Shortcut — no transactional outbox/reconciler:** if Redis is unavailable after commit, the submit still succeeds and the review row is marked `FAILED` best-effort with a fixed enqueue error message. Add an outbox or reconciler before relying on this under real outages.
- **API exposure:** risk status is not included in application responses in this phase. Tests read it from `risk_reviews` for the application's current `submissionVersion`.

The risk e2e suite (`test/risk-review.e2e-spec.ts`) needs Postgres and Redis running and the seeded demo users. It overrides the provider token and shortens the job backoff for tests.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

To add it to this project, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It installs `@nestjs/observe`, wires it into `AppModule` and `main.ts`, and writes the app key and secret into `.env`, which every `nest start` script (`start`, `start:dev`, `start:debug`) then loads. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand:

```bash
$ npm install @nestjs/observe
```

Then follow the [setup guide](https://docs.nestjs.com/observability/sdk) - it takes a single import and an app key.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
