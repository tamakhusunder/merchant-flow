import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from './user.entity';

export enum ApplicationStatus {
  DRAFT = 'DRAFT',
  SUBMITTED = 'SUBMITTED',
  UNDER_REVIEW = 'UNDER_REVIEW',
  NEEDS_INFO = 'NEEDS_INFO',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

export enum ApplicationDecision {
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  NEEDS_INFO = 'NEEDS_INFO',
}

@Index('idx_merchant_applications_status_created_at', ['status', 'createdAt'])
@Index('idx_merchant_applications_created_by_status', ['createdBy', 'status'])
@Index('idx_merchant_applications_assigned_reviewer_id', ['assignedReviewer'])
@Entity('merchant_applications')
@Check(
  'ck_merchant_applications_decision_reason',
  "NOT (decision IN ('REJECTED', 'NEEDS_INFO') AND (decision_reason IS NULL OR btrim(decision_reason) = ''))",
)
export class MerchantApplication {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'business_name', length: 255 })
  businessName: string;

  @Column({ name: 'registration_number', length: 255 })
  registrationNumber: string;

  @Column({ name: 'contact_email', length: 255 })
  contactEmail: string;

  @Column({
    type: 'enum',
    enum: ApplicationStatus,
    enumName: 'application_status',
    default: ApplicationStatus.DRAFT,
  })
  status: ApplicationStatus;

  @ManyToOne(() => User, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'created_by' })
  createdBy: User;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'assigned_reviewer_id' })
  assignedReviewer: User | null;

  @Column({
    type: 'enum',
    enum: ApplicationDecision,
    enumName: 'application_decision',
    nullable: true,
  })
  decision: ApplicationDecision | null;

  @Column({ name: 'decision_reason', type: 'text', nullable: true })
  decisionReason: string | null;

  @Column({ name: 'submission_version', type: 'int', default: 0 })
  submissionVersion: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
