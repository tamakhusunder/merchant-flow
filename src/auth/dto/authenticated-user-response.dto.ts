import { ApiProperty } from '@nestjs/swagger';
import { UserRole } from '../../database/entities/user.entity';

export class AuthenticatedUserResponseDto {
  @ApiProperty({ format: 'uuid' })
  sub: string;

  @ApiProperty({ enum: UserRole })
  role: UserRole;

  @ApiProperty()
  email: string;

  @ApiProperty()
  name: string;
}
