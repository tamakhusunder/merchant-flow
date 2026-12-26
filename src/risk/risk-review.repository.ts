import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditLog, AuditAction } from '../database/entities/audit-log.entity';
import {
  RiskReview,
  RiskReviewStatus,
} from '../database/entities/risk-review.entity';
import { RiskAssessmentResult } from './providers/risk-provider.interface';

const MAX_ERROR_MESSAGE_LENGTH = 200;

export function sanitizeRiskErrorMessage(message: string): string {
  const cleaned = message
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ERROR_MESSAGE_LENGTH);
  return cleaned || 'Risk review failed';
}

@Injectable()
export class RiskReviewsRepository {
  constructor(
    @InjectRepository(RiskReview)
    private readonly riskReviewRepo: Repository<RiskReview>,
    private readonly dataSource: DataSource,
  ) {}

  async insertPending(
    applicationId: string,
    submissionVersion: number,
    manager?: EntityManager,
  ): Promise<void> {
    const repo = manager
      ? manager.getRepository(RiskReview)
      : this.riskReviewRepo;
    await repo.save(
      repo.create({
        application: { id: applicationId },
        submissionVersion,
        status: RiskReviewStatus.PENDING,
        result: {},
        errorMessage: null,
        completedAt: null,
      }),
    );
  }

  async completePending(
    applicationId: string,
    submissionVersion: number,
    result: RiskAssessmentResult,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const updateResult = await manager
        .createQueryBuilder()
        .update(RiskReview)
        .set({
          status: RiskReviewStatus.COMPLETED,
          result: { outcome: result.outcome },
          errorMessage: null,
          completedAt: () => 'now()',
        })
        .where('application_id = :applicationId', { applicationId })
        .andWhere('submission_version = :submissionVersion', {
          submissionVersion,
        })
        .andWhere('status = :pending', {
          pending: RiskReviewStatus.PENDING,
        })
        .execute();

      if ((updateResult.affected ?? 0) !== 1) {
        return false;
      }

      await manager.save(
        manager.create(AuditLog, {
          application: { id: applicationId },
          actor: null,
          action: AuditAction.RISK_RESULT,
          metadata: {
            submissionVersion,
            outcome: result.outcome,
          },
        }),
      );
      return true;
    });
  }

  async failPending(
    applicationId: string,
    submissionVersion: number,
    errorMessage: string,
  ): Promise<boolean> {
    const sanitized = sanitizeRiskErrorMessage(errorMessage);
    return this.dataSource.transaction(async (manager) => {
      const updateResult = await manager
        .createQueryBuilder()
        .update(RiskReview)
        .set({
          status: RiskReviewStatus.FAILED,
          errorMessage: sanitized,
          completedAt: () => 'now()',
        })
        .where('application_id = :applicationId', { applicationId })
        .andWhere('submission_version = :submissionVersion', {
          submissionVersion,
        })
        .andWhere('status = :pending', {
          pending: RiskReviewStatus.PENDING,
        })
        .execute();
      return (updateResult.affected ?? 0) === 1;
    });
  }
}
