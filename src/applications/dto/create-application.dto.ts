import { ApiProperty } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';

export class CreateApplicationDto {
  @ApiProperty({
    description: 'Legal business name',
    example: 'Acme Corporation',
    maxLength: 255,
  })
  @Transform(({ value }: TransformFnParams) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 255)
  businessName: string;

  @ApiProperty({
    description: 'Business registration number',
    example: 'REG-2026-0001',
    maxLength: 255,
  })
  @Transform(({ value }: TransformFnParams) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 255)
  registrationNumber: string;

  @ApiProperty({
    description: 'Contact email (trimmed and lowercased)',
    example: 'contact@acme.example.com',
    maxLength: 255,
  })
  @Transform(({ value }: TransformFnParams) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(255)
  contactEmail: string;
}
