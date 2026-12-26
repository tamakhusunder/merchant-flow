import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { isUUID } from 'class-validator';
import { RISK_REVIEW_QUEUE, RiskReviewJobData } from './risk.constants';
import { RiskReviewsRepository } from './risk-review.repository';
import { RISK_PROVIDER } from './providers/risk-provider.interface';
import type { RiskProvider } from './providers/risk-provider.interface';

const RISK_ASSESSMENT_FAILED_MESSAGE = 'Risk provider assessment failed';

function isValidRiskReviewJobData(data: unknown): data is RiskReviewJobData {
  if (typeof data !== 'object' || data === null) {
    return false;
  }
  const { applicationId, submissionVersion } = data as Record<string, unknown>;
  return (
    typeof applicationId === 'string' &&
    isUUID(applicationId) &&
    typeof submissionVersion === 'number' &&
    Number.isInteger(submissionVersion) &&
    submissionVersion > 0
  );
}

@Processor(RISK_REVIEW_QUEUE)
export class RiskReviewProcessor extends WorkerHost {
  constructor(
    @Inject(RISK_PROVIDER)
    private readonly riskProvider: RiskProvider,
    private readonly riskReviewRepository: RiskReviewsRepository,
  ) {
    super();
  }

  async process(job: Job<RiskReviewJobData>): Promise<void> {
    if (!isValidRiskReviewJobData(job.data)) {
      throw new UnrecoverableError('Invalid risk review job payload');
    }

    const { applicationId, submissionVersion } = job.data;

    try {
      const result = await this.riskProvider.assess({
        applicationId,
        submissionVersion,
      });
      await this.riskReviewRepository.completePending(
        applicationId,
        submissionVersion,
        { outcome: result.outcome },
      );
    } catch (error) {
      const attempts = job.opts.attempts ?? 1;
      if (job.attemptsMade + 1 >= attempts) {
        try {
          await this.riskReviewRepository.failPending(
            applicationId,
            submissionVersion,
            RISK_ASSESSMENT_FAILED_MESSAGE,
          );
        } catch {
          // best-effort failure state; the original error still fails the job
        }
      }
      throw error;
    }
  }
}
