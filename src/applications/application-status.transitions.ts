import { ConflictException } from '@nestjs/common';
import { ApplicationStatus } from '../database/entities/merchant-application.entity';

export const ALLOWED_TRANSITIONS: Readonly<
  Record<ApplicationStatus, readonly ApplicationStatus[]>
> = {
  [ApplicationStatus.DRAFT]: [ApplicationStatus.SUBMITTED],
  [ApplicationStatus.SUBMITTED]: [ApplicationStatus.UNDER_REVIEW],
  [ApplicationStatus.UNDER_REVIEW]: [
    ApplicationStatus.APPROVED,
    ApplicationStatus.REJECTED,
    ApplicationStatus.NEEDS_INFO,
  ],
  [ApplicationStatus.NEEDS_INFO]: [
    ApplicationStatus.DRAFT,
    ApplicationStatus.SUBMITTED,
  ],
  [ApplicationStatus.APPROVED]: [],
  [ApplicationStatus.REJECTED]: [],
};

export const EDITABLE_STATUSES: readonly ApplicationStatus[] = [
  ApplicationStatus.DRAFT,
  ApplicationStatus.NEEDS_INFO,
];

export function canTransition(
  from: ApplicationStatus,
  to: ApplicationStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransition(
  from: ApplicationStatus,
  to: ApplicationStatus,
): void {
  if (!canTransition(from, to)) {
    throw new ConflictException(`Illegal transition from ${from} to ${to}`);
  }
}

export function assertEditable(status: ApplicationStatus): void {
  if (!EDITABLE_STATUSES.includes(status)) {
    throw new ConflictException(`Application in ${status} is not editable`);
  }
}
