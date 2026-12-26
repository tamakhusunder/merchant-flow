import type { JobsOptions } from 'bullmq';

export const RISK_REVIEW_QUEUE = 'risk-review';
export const RISK_REVIEW_JOB = 'risk-review';

export function riskReviewJobId(
  applicationId: string,
  submissionVersion: number,
): string {
  return `risk-${applicationId}-${submissionVersion}`;
}

export const RISK_REVIEW_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 1000 },
};

export interface RiskReviewJobData {
  applicationId: string;
  submissionVersion: number;
}
