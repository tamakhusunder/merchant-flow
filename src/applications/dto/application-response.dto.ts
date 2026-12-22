import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ApplicationResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ maxLength: 255 })
  businessName: string;

  @ApiProperty({ maxLength: 255 })
  registrationNumber: string;

  @ApiProperty({ maxLength: 255 })
  contactEmail: string;

  @ApiProperty({
    enum: [
      'DRAFT',
      'SUBMITTED',
      'UNDER_REVIEW',
      'NEEDS_INFO',
      'APPROVED',
      'REJECTED',
    ],
  })
  status: string;

  @ApiPropertyOptional({
    enum: ['APPROVED', 'REJECTED', 'NEEDS_INFO'],
    nullable: true,
  })
  decision: string | null;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  decisionReason: string | null;

  @ApiProperty()
  submissionVersion: number;

  @ApiProperty()
  createdById: string;

  @ApiPropertyOptional()
  assignedReviewerId: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
