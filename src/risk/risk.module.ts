import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditLog } from '../database/entities/audit-log.entity';
import { RiskReview } from '../database/entities/risk-review.entity';
import { RISK_REVIEW_QUEUE } from './risk.constants';
import { RiskReviewProcessor } from './risk-review.processor';
import { RiskReviewsRepository } from './risk-review.repository';
import { RiskService } from './risk.service';
import { RISK_PROVIDER } from './providers/risk-provider.interface';
import { StubRiskProvider } from './providers/stub-risk.provider';

@Module({
  imports: [
    TypeOrmModule.forFeature([RiskReview, AuditLog]),
    BullModule.registerQueue({ name: RISK_REVIEW_QUEUE }),
  ],
  providers: [
    RiskService,
    RiskReviewsRepository,
    RiskReviewProcessor,
    { provide: RISK_PROVIDER, useClass: StubRiskProvider },
  ],
  exports: [RiskService],
})
export class RiskModule {}
