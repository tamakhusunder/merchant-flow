import 'dotenv/config';
import { AppDataSource } from '../data-source';
import { User, UserRole } from '../entities/user.entity';
import { hashPassword } from '../../common/security/password';

export interface SeedUser {
  name: string;
  role: UserRole;
  emailEnvVar: string;
  passwordEnvVar: string;
}

const DEMO_USERS: readonly SeedUser[] = [
  {
    name: 'Admin',
    role: UserRole.ADMIN,
    emailEnvVar: 'SEED_ADMIN_EMAIL',
    passwordEnvVar: 'SEED_ADMIN_PASSWORD',
  },
  {
    name: 'Reviewer',
    role: UserRole.REVIEWER,
    emailEnvVar: 'SEED_REVIEWER_EMAIL',
    passwordEnvVar: 'SEED_REVIEWER_PASSWORD',
  },
  {
    name: 'Sales',
    role: UserRole.SALES,
    emailEnvVar: 'SEED_SALES_EMAIL',
    passwordEnvVar: 'SEED_SALES_PASSWORD',
  },
];

const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 72;
const BCRYPT_ROUNDS = 10;

/**
 * Seed (or reset) demo users by email. Idempotent: running twice yields one
 * row per user because it upserts on `email`. Passwords are reset on every
 * run — intentional for demo data, documented in README.
 *
 * Reads each user's *_EMAIL and *_PASSWORD env vars from the environment
 * (never from git). Exits non-zero with a clear message when any is missing
 * or invalid.
 */
async function seedDemoUsers(seedUsers: readonly SeedUser[]) {
  await AppDataSource.initialize();

  try {
    const passwords = readSeedPasswords(seedUsers);
    const emails = readSeedEmails(seedUsers);

    const users = await Promise.all(
      seedUsers.map(async (seedUser) => ({
        email: emails[seedUser.emailEnvVar],
        name: seedUser.name,
        role: seedUser.role,
        passwordHash: await hashPassword(
          passwords[seedUser.passwordEnvVar],
          BCRYPT_ROUNDS,
        ),
        isActive: true,
      })),
    );

    const userRepository = AppDataSource.getRepository(User);
    await userRepository.upsert(users, ['email']);

    for (const user of users) {
      console.log(`seeded ${user.email} (role=${user.role})`);
    }
  } finally {
    await AppDataSource.destroy();
  }
}

export function runSeed(seedUsers: readonly SeedUser[]) {
  void seedDemoUsers(seedUsers).catch((error) => {
    console.error(
      `Seed failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}

function readSeedPasswords(seedUsers: readonly SeedUser[]) {
  const passwords: Record<string, string> = {};
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const { passwordEnvVar: envVar } of seedUsers) {
    const value = process.env[envVar];
    if (!value || value.trim().length === 0) {
      missing.push(envVar);
      continue;
    }
    if (
      value.length < PASSWORD_MIN_LENGTH ||
      value.length > PASSWORD_MAX_LENGTH
    ) {
      invalid.push(
        `${envVar} (${value.length} chars, must be ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH})`,
      );
      continue;
    }
    passwords[envVar] = value;
  }

  const problems = [
    ...missing.map((v) => `Missing required ${v}`),
    ...invalid.map((v) => `Invalid ${v}`),
  ];
  if (problems.length > 0) {
    console.error(
      `Seed failed:\n- ${problems.join('\n- ')}\nSet SEED_*_PASSWORD in .env (never commit real values).`,
    );
    process.exit(1);
  }

  return passwords;
}

function readSeedEmails(seedUsers: readonly SeedUser[]) {
  const emails: Record<string, string> = {};
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const { emailEnvVar: envVar } of seedUsers) {
    const value = process.env[envVar];
    if (!value || value.trim().length === 0) {
      missing.push(envVar);
      continue;
    }
    // Basic sanity check so a malformed env value fails fast rather than
    // inserting a bad email into the database.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      invalid.push(`${envVar} (not a valid email)`);
      continue;
    }
    emails[envVar] = value.trim().toLowerCase();
  }

  const problems = [
    ...missing.map((v) => `Missing required ${v}`),
    ...invalid.map((v) => `Invalid ${v}`),
  ];
  if (problems.length > 0) {
    console.error(
      `Seed failed:\n- ${problems.join('\n- ')}\nSet SEED_*_EMAIL in .env (these are identifiers, not secrets).`,
    );
    process.exit(1);
  }

  return emails;
}

if (require.main === module) {
  runSeed(DEMO_USERS);
}
