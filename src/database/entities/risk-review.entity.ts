import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { MerchantApplication } from './merchant-application.entity';

export enum RiskReviewStatus {
  PENDING = 'PENDING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

@Entity('risk_reviews')
@Unique('uq_risk_reviews_application_version', [
  'application',
  'submissionVersion',
])
export class RiskReview {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => MerchantApplication, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'application_id' })
  application: MerchantApplication;

  @Column({ name: 'submission_version', type: 'int' })
  submissionVersion: number;

  @Column({
    type: 'enum',
    enum: RiskReviewStatus,
    enumName: 'risk_review_status',
    default: RiskReviewStatus.PENDING,
  })
  status: RiskReviewStatus;

  @Column({ type: 'jsonb', default: {} })
  result: Record<string, unknown>;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;
}
