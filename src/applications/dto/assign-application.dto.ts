import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AssignApplicationDto {
  @ApiProperty({
    description: 'UUID of the active REVIEWER (or ADMIN) to assign',
    example: '53088cc9-4e37-4cd2-86eb-06356fb5a149',
  })
  @IsUUID('4')
  reviewerId: string;
}
