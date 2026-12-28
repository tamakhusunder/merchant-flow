import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { AuditAction } from '../src/database/entities/audit-log.entity';
import { RiskReviewStatus } from '../src/database/entities/risk-review.entity';
import {
  RISK_REVIEW_JOB_OPTIONS,
  RISK_REVIEW_QUEUE,
  RiskReviewJobData,
  riskReviewJobId,
} from '../src/risk/risk.constants';
import { RiskReviewProcessor } from '../src/risk/risk-review.processor';
import { RiskService } from '../src/risk/risk.service';
import { RISK_PROVIDER } from '../src/risk/providers/risk-provider.interface';
import type {
  RiskAssessmentInput,
  RiskAssessmentResult,
} from '../src/risk/providers/risk-provider.interface';
import { deterministicRiskOutcome } from '../src/risk/providers/stub-risk.provider';

jest.setTimeout(30000);

interface RiskReviewRow {
  id: string;
  application_id: string;
  submission_version: number;
  status: string;
  result: Record<string, unknown>;
  error_message: string | null;
  created_at: Date;
  completed_at: Date | null;
}

interface AuditLogRow {
  id: string;
  application_id: string;
  actor_id: string | null;
  action: string;
  metadata: Record<string, unknown>;
}

interface DemoUser {
  token: string;
  id: string;
}

const originalBackoff = RISK_REVIEW_JOB_OPTIONS.backoff;

describe('Risk review (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let queue: Queue<RiskReviewJobData>;
  let riskService: RiskService;
  let processor: RiskReviewProcessor;
  let admin: DemoUser;
  let reviewer: DemoUser;
  let sales: DemoUser;
  let assessImpl: (input: RiskAssessmentInput) => Promise<RiskAssessmentResult>;
  const assessMock = jest.fn((input: RiskAssessmentInput) => assessImpl(input));

  async function waitFor<T>(
    produce: () => Promise<T | null>,
    timeoutMs = 10000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await produce();
      if (value !== null) {
        return value;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Timed out waiting for condition');
  }

  async function waitForJobState(
    jobId: string,
    expectedState: string,
  ): Promise<void> {
    await waitFor(async () => {
      const job = await queue.getJob(jobId);
      if (!job) {
        return null;
      }
      const state = await job.getState();
      return state === expectedState ? true : null;
    });
  }

  async function getRiskRows(applicationId: string): Promise<RiskReviewRow[]> {
    return dataSource.query<RiskReviewRow[]>(
      `SELECT id, application_id, submission_version, status, result,
              error_message, created_at, completed_at
         FROM risk_reviews
        WHERE application_id = $1
        ORDER BY submission_version`,
      [applicationId],
    );
  }

  async function waitForRiskRow(
    applicationId: string,
    submissionVersion: number,
    predicate: (row: RiskReviewRow) => boolean,
  ): Promise<RiskReviewRow> {
    return waitFor(async () => {
      const rows = await getRiskRows(applicationId);
      const row = rows.find(
        (candidate) => candidate.submission_version === submissionVersion,
      );
      return row && predicate(row) ? row : null;
    });
  }

  async function getAuditRows(applicationId: string): Promise<AuditLogRow[]> {
    return dataSource.query<AuditLogRow[]>(
      `SELECT id, application_id, actor_id, action, metadata
         FROM audit_logs
        WHERE application_id = $1
        ORDER BY created_at`,
      [applicationId],
    );
  }

  async function createDraftApplication(token: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/applications')
      .set('Authorization', `Bearer ${token}`)
      .send({
        businessName: 'Risk Test Business',
        registrationNumber: 'REG-RISK-0001',
        contactEmail: 'owner@example.com',
      })
      .expect(201);

    return (response.body as { data: { id: string } }).data.id;
  }

  async function submitApplication(id: string): Promise<void> {
    await request(app.getHttpServer())
      .patch(`/applications/${id}`)
      .set('Authorization', `Bearer ${sales.token}`)
      .send({ status: 'SUBMITTED' })
      .expect(200);
  }

  async function assignToReviewer(id: string): Promise<void> {
    await request(app.getHttpServer())
      .post(`/applications/${id}/assign`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reviewerId: reviewer.id })
      .expect(201);
  }

  async function decide(
    id: string,
    decision: 'APPROVED' | 'NEEDS_INFO',
    decisionReason?: string,
  ): Promise<void> {
    await request(app.getHttpServer())
      .post(`/applications/${id}/decision`)
      .set('Authorization', `Bearer ${reviewer.token}`)
      .send({ decision, decisionReason })
      .expect(201);
  }

  async function login(email: string, password: string): Promise<DemoUser> {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    const data = (
      response.body as { data: { accessToken: string; user: { id: string } } }
    ).data;
    return { token: data.accessToken, id: data.user.id };
  }

  function fakeJob(data: unknown, attempts = 1): Job<RiskReviewJobData> {
    return {
      data,
      opts: { attempts },
      attemptsMade: 0,
    } as unknown as Job<RiskReviewJobData>;
  }

  beforeAll(async () => {
    RISK_REVIEW_JOB_OPTIONS.backoff = { type: 'fixed', delay: 20 };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RISK_PROVIDER)
      .useValue({ assess: assessMock })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    dataSource = app.get(DataSource);
    queue = app.get<Queue<RiskReviewJobData>>(getQueueToken(RISK_REVIEW_QUEUE));
    riskService = app.get(RiskService);
    processor = app.get(RiskReviewProcessor);

    admin = await login(
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    reviewer = await login(
      process.env.SEED_REVIEWER_EMAIL!,
      process.env.SEED_REVIEWER_PASSWORD!,
    );
    sales = await login(
      process.env.SEED_SALES_EMAIL!,
      process.env.SEED_SALES_PASSWORD!,
    );
  });

  beforeEach(async () => {
    assessImpl = (input) =>
      Promise.resolve({
        outcome: deterministicRiskOutcome(input.applicationId),
      });
    assessMock.mockReset();
    assessMock.mockImplementation((input) => assessImpl(input));

    await queue.pause();
    await queue.obliterate({ force: true });
    await dataSource.query('DELETE FROM audit_logs');
    await dataSource.query('DELETE FROM risk_reviews');
    await dataSource.query('DELETE FROM merchant_applications');
    await queue.resume();
  });

  afterAll(async () => {
    RISK_REVIEW_JOB_OPTIONS.backoff = originalBackoff;
    try {
      await queue.pause();
      await queue.obliterate({ force: true });
    } catch {
      // best-effort test queue cleanup
    }
    await app.close();
  });

  it('creates one PENDING review and one deterministic job on submit', async () => {
    await queue.pause();

    const applicationId = await createDraftApplication(sales.token);
    await submitApplication(applicationId);

    const rows = await getRiskRows(applicationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      submission_version: 1,
      status: RiskReviewStatus.PENDING,
      result: {},
      error_message: null,
      completed_at: null,
    });

    const [application] = await dataSource.query<
      { submission_version: number; status: string }[]
    >(
      `SELECT submission_version, status
         FROM merchant_applications
        WHERE id = $1`,
      [applicationId],
    );
    expect(application).toEqual({
      submission_version: 1,
      status: 'SUBMITTED',
    });

    const jobId = riskReviewJobId(applicationId, 1);
    const job = await queue.getJob(jobId);
    expect(job).not.toBeUndefined();
    expect(job?.id).toBe(jobId);
    expect(job?.data).toEqual({ applicationId, submissionVersion: 1 });
  });

  it('worker completes deterministically and writes one RISK_RESULT audit row', async () => {
    const applicationId = await createDraftApplication(sales.token);
    await submitApplication(applicationId);

    const row = await waitForRiskRow(
      applicationId,
      1,
      (candidate) => candidate.status === RiskReviewStatus.COMPLETED,
    );
    await waitForJobState(riskReviewJobId(applicationId, 1), 'completed');

    const expectedOutcome = deterministicRiskOutcome(applicationId);
    expect(row.result).toEqual({ outcome: expectedOutcome });
    expect(row.error_message).toBeNull();
    expect(row.completed_at).not.toBeNull();

    const audits = await getAuditRows(applicationId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      application_id: applicationId,
      actor_id: null,
      action: AuditAction.RISK_RESULT,
      metadata: { submissionVersion: 1, outcome: expectedOutcome },
    });
    expect(Object.keys(audits[0].metadata).sort()).toEqual([
      'outcome',
      'submissionVersion',
    ]);
    expect(JSON.stringify(audits[0].metadata)).not.toContain(
      'owner@example.com',
    );
    expect(JSON.stringify(audits[0].metadata)).not.toContain(
      'Risk Test Business',
    );
  });

  it('replay is idempotent and adds no state change or audit row', async () => {
    const applicationId = await createDraftApplication(sales.token);
    await submitApplication(applicationId);

    const completed = await waitForRiskRow(
      applicationId,
      1,
      (candidate) => candidate.status === RiskReviewStatus.COMPLETED,
    );
    const jobId = riskReviewJobId(applicationId, 1);
    await waitForJobState(jobId, 'completed');

    const existingJob = await queue.getJob(jobId);
    await existingJob?.remove();
    await riskService.enqueueReview(applicationId, 1);
    await waitForJobState(jobId, 'completed');

    const rows = await getRiskRows(applicationId);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe(RiskReviewStatus.COMPLETED);
    expect(rows[0].result).toEqual(completed.result);
    expect(rows[0].completed_at).toEqual(completed.completed_at);
    expect(await getAuditRows(applicationId)).toHaveLength(1);
  });

  it('retries transient provider failures then succeeds without writing FAILED', async () => {
    let calls = 0;
    const observedStatuses: string[] = [];
    assessImpl = async (input) => {
      calls += 1;
      const rows = await getRiskRows(input.applicationId);
      observedStatuses.push(rows[0]?.status ?? 'MISSING');
      if (calls < 3) {
        throw new Error('transient provider outage');
      }
      return { outcome: 'PASSED' };
    };

    const applicationId = await createDraftApplication(sales.token);
    await submitApplication(applicationId);

    const row = await waitForRiskRow(
      applicationId,
      1,
      (candidate) => candidate.status === RiskReviewStatus.COMPLETED,
    );
    await waitForJobState(riskReviewJobId(applicationId, 1), 'completed');

    expect(calls).toBe(3);
    expect(observedStatuses).toEqual(['PENDING', 'PENDING', 'PENDING']);
    expect(row.result).toEqual({ outcome: 'PASSED' });
    expect(row.error_message).toBeNull();
    expect(await getAuditRows(applicationId)).toHaveLength(1);
  });

  it('marks FAILED after exhausted retries with sanitized message and no audit', async () => {
    assessImpl = () =>
      Promise.reject(
        new Error('provider failed for owner@example.com token=secret'),
      );

    const applicationId = await createDraftApplication(sales.token);
    await submitApplication(applicationId);

    const failed = await waitForRiskRow(
      applicationId,
      1,
      (candidate) => candidate.status === RiskReviewStatus.FAILED,
    );
    await waitForJobState(riskReviewJobId(applicationId, 1), 'failed');

    expect(failed.error_message).toBe('Risk provider assessment failed');
    expect(failed.error_message).not.toContain('owner@example.com');
    expect(failed.error_message).not.toContain('token=secret');
    expect(failed.completed_at).not.toBeNull();
    expect(await getAuditRows(applicationId)).toHaveLength(0);

    assessImpl = () => Promise.resolve({ outcome: 'PASSED' });
    await expect(
      processor.process(fakeJob({ applicationId, submissionVersion: 1 })),
    ).resolves.toBeUndefined();

    const rows = await getRiskRows(applicationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: RiskReviewStatus.FAILED,
      error_message: 'Risk provider assessment failed',
      completed_at: failed.completed_at,
    });
    expect(await getAuditRows(applicationId)).toHaveLength(0);
  });

  it('resubmission creates a new version with its own review and audit row', async () => {
    const applicationId = await createDraftApplication(sales.token);
    await submitApplication(applicationId);

    const first = await waitForRiskRow(
      applicationId,
      1,
      (candidate) => candidate.status === RiskReviewStatus.COMPLETED,
    );
    await waitForJobState(riskReviewJobId(applicationId, 1), 'completed');

    await assignToReviewer(applicationId);
    await decide(applicationId, 'NEEDS_INFO', 'Need updated registration');
    await submitApplication(applicationId);

    const second = await waitForRiskRow(
      applicationId,
      2,
      (candidate) => candidate.status === RiskReviewStatus.COMPLETED,
    );
    await waitForJobState(riskReviewJobId(applicationId, 2), 'completed');

    const rows = await getRiskRows(applicationId);
    expect(rows.map((row) => row.submission_version)).toEqual([1, 2]);
    expect(rows.map((row) => row.status)).toEqual([
      RiskReviewStatus.COMPLETED,
      RiskReviewStatus.COMPLETED,
    ]);
    expect(rows[0].result).toEqual(first.result);
    expect(rows[0].completed_at).toEqual(first.completed_at);
    expect(second.result).toEqual({
      outcome: deterministicRiskOutcome(applicationId),
    });

    const [application] = await dataSource.query<
      { submission_version: number; status: string }[]
    >(
      `SELECT submission_version, status
         FROM merchant_applications
        WHERE id = $1`,
      [applicationId],
    );
    expect(application).toEqual({
      submission_version: 2,
      status: 'SUBMITTED',
    });

    const audits = await getAuditRows(applicationId);
    expect(audits).toHaveLength(2);
    expect(audits.map((audit) => audit.metadata)).toEqual([
      {
        submissionVersion: 1,
        outcome: deterministicRiskOutcome(applicationId),
      },
      {
        submissionVersion: 2,
        outcome: deterministicRiskOutcome(applicationId),
      },
    ]);
    expect(audits.every((audit) => audit.actor_id === null)).toBe(true);
    expect(
      audits.every((audit) => audit.action === AuditAction.RISK_RESULT),
    ).toBe(true);
  });

  it('non-submit paths write no reviews, audits or jobs', async () => {
    const applicationId = await createDraftApplication(sales.token);
    const jobId = riskReviewJobId(applicationId, 1);

    expect(await getRiskRows(applicationId)).toHaveLength(0);
    expect(await getAuditRows(applicationId)).toHaveLength(0);
    expect(await queue.getJob(jobId)).toBeUndefined();

    await request(app.getHttpServer())
      .patch(`/applications/${applicationId}`)
      .set('Authorization', `Bearer ${sales.token}`)
      .send({ businessName: 'Edited Draft Name' })
      .expect(200);
    expect(await getRiskRows(applicationId)).toHaveLength(0);
    expect(await getAuditRows(applicationId)).toHaveLength(0);
    expect(await queue.getJob(jobId)).toBeUndefined();

    await request(app.getHttpServer())
      .patch(`/applications/${applicationId}`)
      .set('Authorization', `Bearer ${sales.token}`)
      .send({ status: 'DRAFT' })
      .expect(409);
    expect(await getRiskRows(applicationId)).toHaveLength(0);
    expect(await getAuditRows(applicationId)).toHaveLength(0);
    expect(await queue.getJob(jobId)).toBeUndefined();

    await request(app.getHttpServer())
      .patch(`/applications/${applicationId}`)
      .set('Authorization', `Bearer ${reviewer.token}`)
      .send({ status: 'SUBMITTED' })
      .expect(403);
    expect(await getRiskRows(applicationId)).toHaveLength(0);
    expect(await getAuditRows(applicationId)).toHaveLength(0);
    expect(await queue.getJob(jobId)).toBeUndefined();

    await submitApplication(applicationId);
    await waitForRiskRow(
      applicationId,
      1,
      (candidate) => candidate.status === RiskReviewStatus.COMPLETED,
    );
    await waitForJobState(jobId, 'completed');
    await assignToReviewer(applicationId);
    await decide(applicationId, 'NEEDS_INFO', 'Need more documents');

    expect(await getRiskRows(applicationId)).toHaveLength(1);
    expect(await getAuditRows(applicationId)).toHaveLength(1);

    await request(app.getHttpServer())
      .patch(`/applications/${applicationId}`)
      .set('Authorization', `Bearer ${sales.token}`)
      .send({ status: 'DRAFT' })
      .expect(200);

    expect(await getRiskRows(applicationId)).toHaveLength(1);
    expect(await getAuditRows(applicationId)).toHaveLength(1);
    expect(
      await queue.getJob(riskReviewJobId(applicationId, 2)),
    ).toBeUndefined();

    const [application] = await dataSource.query<
      { submission_version: number; status: string }[]
    >(
      `SELECT submission_version, status
         FROM merchant_applications
        WHERE id = $1`,
      [applicationId],
    );
    expect(application).toEqual({
      submission_version: 1,
      status: 'DRAFT',
    });
  });

  it('does not gate assignment or decision on completed risk review', async () => {
    await queue.pause();

    const applicationId = await createDraftApplication(sales.token);
    await submitApplication(applicationId);

    const pending = await waitForRiskRow(
      applicationId,
      1,
      (candidate) => candidate.status === RiskReviewStatus.PENDING,
    );
    expect(pending.status).toBe(RiskReviewStatus.PENDING);

    await assignToReviewer(applicationId);
    await decide(applicationId, 'APPROVED');

    const [application] = await dataSource.query<
      { status: string; submission_version: number }[]
    >(
      `SELECT status, submission_version
         FROM merchant_applications
        WHERE id = $1`,
      [applicationId],
    );
    expect(application).toEqual({
      status: 'APPROVED',
      submission_version: 1,
    });

    const rows = await getRiskRows(applicationId);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe(RiskReviewStatus.PENDING);
    expect(await getAuditRows(applicationId)).toHaveLength(0);
  });
});
