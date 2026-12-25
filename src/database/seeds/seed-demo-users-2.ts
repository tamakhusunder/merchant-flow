import { UserRole } from '../entities/user.entity';
import { runSeed, SeedUser } from './seed-demo-users';

const DEMO_USERS_2: readonly SeedUser[] = [
  {
    name: 'Admin 2',
    role: UserRole.ADMIN,
    emailEnvVar: 'SEED_ADMIN_EMAIL_2',
    passwordEnvVar: 'SEED_ADMIN_PASSWORD_2',
  },
  {
    name: 'Reviewer 2',
    role: UserRole.REVIEWER,
    emailEnvVar: 'SEED_REVIEWER_EMAIL_2',
    passwordEnvVar: 'SEED_REVIEWER_PASSWORD_2',
  },
  {
    name: 'Sales 2',
    role: UserRole.SALES,
    emailEnvVar: 'SEED_SALES_EMAIL_2',
    passwordEnvVar: 'SEED_SALES_PASSWORD_2',
  },
];

runSeed(DEMO_USERS_2);
