import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApplicationDecision } from '../../database/entities/merchant-application.entity';

export class DecisionDto {
  @ApiProperty({
    description: 'Decision to record',
    enum: ApplicationDecision,
    example: ApplicationDecision.APPROVED,
  })
  @IsEnum(ApplicationDecision)
  decision: ApplicationDecision;

  @ApiPropertyOptional({
    description:
      'Required for REJECTED and NEEDS_INFO decisions, optional for APPROVED',
    example: 'Needs clarification on registration documents',
    maxLength: 2000,
  })
  @Transform(({ value }: TransformFnParams) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  decisionReason?: string;
}
