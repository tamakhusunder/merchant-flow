import { UserRole } from '../../database/entities/user.entity';

export interface AuthenticatedUser {
  sub: string;
  role: UserRole;
  email: string;
  name: string;
}
