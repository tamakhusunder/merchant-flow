# **Senior Backend Engineer Take-Home Assignment (NestJS)** 

**Maximum expected effort:** 6-8 hours _(Returned within 3 to 5 calendar days)_ 

## **Overview & Evaluation Philosophy** 

This assignment evaluates senior-level engineering capability against a production-oriented merchant payments and operations platform. The goal is not to build a production-complete system, but to prioritize highest-value core requirements, demonstrate sound trade-offs, and maintain clean architecture. 

Evaluations are graded on a 1–4 scale across key areas with a mandatory passing threshold. 

#### **Automatic-Fail Conditions:** 

- Committed secrets, API keys, or credentials. 

- Any authorization or object-level security bypass. 

- Inclusion of real personal, customer, or payment card data. 

- Plagiarized or copied work. 

- Inability of the candidate to explain their own code during the review interview. 

## **1. Technology Requirements** 

- TypeScript and Node.js. 

- NestJS 10+ with modular architecture, dependency injection, DTOs, validation, guards, interceptors/pipes, and centralized error handling. 

- PostgreSQL with TypeORM and reviewed migrations (PostgreSQL is fully acceptable for audit logs in this time-box). 

- Redis and BullMQ for asynchronous risk-review processing. 

- JWT authentication and role/policy-based authorization. 

- OpenAPI/Swagger documentation. 

- Jest for unit tests and Supertest for integration tests. 

- Docker Compose for local development. 

## **2. Core Domain & Object-Level Authorization** 

Use the following simplified roles: 

- **ADMIN** — full operational access. 

- **REVIEWER** — can review applications and make risk decisions. 

- **SALES** — can create and update merchant applications but cannot approve them. 

### **Object-Level Authorization Rules:** 

- **SALES users** may view and edit _only_ the applications they created. Integration tests must explicitly verify that a SALES user cannot read or change another user's application by ID. 

- **Only the assigned REVIEWER** may record a risk decision on an application. 

A merchant application contains, at minimum: business name, legal business name, business type, owner/contact information, requested processing information, application status, risk status, timestamps, and assigned reviewer. 

## **3. Required Functionality (6–8 Hour Core)** 

- **A. Authentication & Authorization:** Implement login/token issuance, JWT route protection, role/policy checks, and strict object-level isolation for SALES users. 

- **B. Merchant Application Lifecycle:** Create, update (while editable), retrieve, list (with status filtering and pagination), assign to a reviewer, and allow a reviewer to approve/reject/request info while preventing invalid state transitions. 

- **C. Asynchronous Risk Review:** Submitting an application enqueues a background job via BullMQ. The worker simulates a third-party risk/KYB 

response, persists results, updates state, implements retries with backoff, and ensures idempotency. 

- **E. Audit Trail & Sensitive Data:** Record significant actions (creation, assignment, review decision). Do not log passwords, tokens, or raw secrets. Mask/redact sensitive fields and document fields requiring field-level encryption. 

#### **Optional Enhancements (Skip unless core is fully completed):** 

- Webhook integration (3D callback with signature validation and idempotency). 

- MongoDB integration for audit storage. 

- A separate Architecture Decision Record (ADR). 

## **4. Testing Requirements** 

- Meaningful unit tests for core business rules. 

- Integration/API tests covering authentication, lifecycle transitions, risk processing, and **explicitly demonstrating that authorization rules cannot be bypassed** . 

## **5. Evaluation Rubric** 

|**Area**|**Weigh**<br>**t**|
|---|---|
|**NestJS architecture & TypeScript quality**|15%|
|**API/domain design & business rules**|15%|
|**PostgreSQL/ORM/data modeling**|15%|
|**Async processing, idempotency &**<br>**reliability**|15%|
|**Security & object-level authorization**|15%|



|**Testing quality**|15%|
|---|---|
|**Documentation, trade-offs & code quality**|10%|



## **6. Submission Guidelines** 

- **Time-Box & Schedule:** Maximum expected effort is 6-8 hours, returned within 3 to 5 calendar days. Deadlines are flexibly adjusted around the Dashain holiday window. 

- **Repository:** Create a public GitHub repository containing complete source code, tests, migrations, and documentation. Grant access to reviewers, including **@lbaral-vp** . 

- **Confidentiality:** Keep the assignment and your solution public until the hiring round closes. 

- **AI Assistance:** AI coding assistants may be used, but candidates remain fully responsible for the code and must briefly disclose tool usage and verification steps. 

- **Ownership:** Candidates retain full ownership of their submission; work is used strictly for evaluation. 

