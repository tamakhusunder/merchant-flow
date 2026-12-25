import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type, type TransformFnParams } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ApplicationStatus } from '../../database/entities/merchant-application.entity';

export class ListApplicationsQueryDto {
  @ApiPropertyOptional({
    description: 'Filter applications by status',
    enum: ApplicationStatus,
  })
  @IsOptional()
  @IsEnum(ApplicationStatus)
  status?: ApplicationStatus;

  @ApiPropertyOptional({ description: 'Page number', default: 1, minimum: 1 })
  @Transform(({ value }: TransformFnParams) =>
    value === undefined || value === '' ? 1 : Number(value),
  )
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    description: 'Page size',
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @Transform(({ value }: TransformFnParams) =>
    value === undefined || value === '' ? 20 : Number(value),
  )
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}
