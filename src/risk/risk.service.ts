import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { EntityManager } from 'typeorm';
import {
  RISK_REVIEW_JOB,
  RISK_REVIEW_JOB_OPTIONS,
  RISK_REVIEW_QUEUE,
  RiskReviewJobData,
  riskReviewJobId,
} from './risk.constants';
import { RiskReviewsRepository } from './risk-review.repository';

@Injectable()
export class RiskService {
  private readonly logger = new Logger(RiskService.name);

  constructor(
    private readonly riskReviewRepository: RiskReviewsRepository,
    @InjectQueue(RISK_REVIEW_QUEUE)
    private readonly queue: Queue<RiskReviewJobData>,
  ) {}

  createPendingReview(
    applicationId: string,
    submissionVersion: number,
    manager?: EntityManager,
  ): Promise<void> {
    return this.riskReviewRepository.insertPending(
      applicationId,
      submissionVersion,
      manager,
    );
  }

  async enqueueReview(
    applicationId: string,
    submissionVersion: number,
  ): Promise<void> {
    try {
      await this.queue.add(
        RISK_REVIEW_JOB,
        { applicationId, submissionVersion },
        {
          ...RISK_REVIEW_JOB_OPTIONS,
          jobId: riskReviewJobId(applicationId, submissionVersion),
        },
      );
    } catch {
      this.logger.warn('Failed to enqueue risk review');
      try {
        await this.riskReviewRepository.failPending(
          applicationId,
          submissionVersion,
          'Failed to enqueue risk review',
        );
      } catch {
        this.logger.warn(
          'Failed to mark risk review as FAILED after enqueue failure',
        );
      }
    }
  }
}
