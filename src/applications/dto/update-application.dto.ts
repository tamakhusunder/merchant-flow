import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { ApplicationStatus } from '../../database/entities/merchant-application.entity';

export class UpdateApplicationDto {
  @ApiPropertyOptional({
    description:
      'Legal business name (editable only while DRAFT or NEEDS_INFO)',
    example: 'Acme Corporation',
    maxLength: 255,
  })
  @Transform(({ value }: TransformFnParams) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @Length(1, 255)
  businessName?: string;

  @ApiPropertyOptional({
    description: 'Business registration number',
    example: 'REG-2026-0001',
    maxLength: 255,
  })
  @Transform(({ value }: TransformFnParams) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @Length(1, 255)
  registrationNumber?: string;

  @ApiPropertyOptional({
    description: 'Contact email (trimmed and lowercased)',
    example: 'contact@acme.example.com',
    maxLength: 255,
  })
  @Transform(({ value }: TransformFnParams) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  contactEmail?: string;

  @ApiPropertyOptional({
    description: 'Submit a DRAFT application',
    example: ApplicationStatus.SUBMITTED,
    enum: [ApplicationStatus.SUBMITTED, ApplicationStatus.DRAFT],
  })
  @IsOptional()
  @IsIn([ApplicationStatus.SUBMITTED, ApplicationStatus.DRAFT])
  status?: ApplicationStatus;
}
