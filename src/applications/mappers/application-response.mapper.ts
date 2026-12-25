import { MerchantApplication } from '../../database/entities/merchant-application.entity';
import { ApplicationResponseDto } from '../dto/application-response.dto';

export function toApplicationResponse(
  app: MerchantApplication,
): ApplicationResponseDto {
  return {
    id: app.id,
    businessName: app.businessName,
    registrationNumber: app.registrationNumber,
    contactEmail: app.contactEmail,
    status: app.status,
    decision: app.decision,
    decisionReason: app.decisionReason,
    submissionVersion: app.submissionVersion,
    createdById: app.createdBy?.id ?? null,
    assignedReviewerId: app.assignedReviewer?.id ?? null,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
  };
}
