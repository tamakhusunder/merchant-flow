import 'dotenv/config';
import { AppDataSource } from '../data-source';
import { User, UserRole } from '../entities/user.entity';
import { hashPassword } from '../../common/security/password';

const SEED_PASSWORD_ENV_VARS = {
  ADMIN: 'SEED_ADMIN_PASSWORD',
  REVIEWER: 'SEED_REVIEWER_PASSWORD',
  SALES: 'SEED_SALES_PASSWORD',
} as const;

const SEED_EMAIL_ENV_VARS = {
  ADMIN: 'SEED_ADMIN_EMAIL',
  REVIEWER: 'SEED_REVIEWER_EMAIL',
  SALES: 'SEED_SALES_EMAIL',
} as const;

const SEED_ROLES = {
  ADMIN: UserRole.ADMIN,
  REVIEWER: UserRole.REVIEWER,
  SALES: UserRole.SALES,
} as const;

const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 72;
const BCRYPT_ROUNDS = 10;

/**
 * Seed (or reset) the three demo users by email. Idempotent: running twice
 * yields exactly three rows because it upserts on `email`. Passwords are reset
 * on every run — intentional for demo data, documented in README.
 *
 * Reads SEED_*_EMAIL and SEED_*_PASSWORD from the environment (never from git).
 * Exits non-zero with a clear message when any is missing or invalid.
 */
async function main() {
  await AppDataSource.initialize();

  try {
    const passwords = readSeedPasswords();
    const emails = readSeedEmails();

    const users = [
      {
        email: emails.ADMIN,
        name: 'Admin',
        role: SEED_ROLES.ADMIN,
        passwordHash: await hashPassword(passwords.ADMIN, BCRYPT_ROUNDS),
        isActive: true,
      },
      {
        email: emails.REVIEWER,
        name: 'Reviewer',
        role: SEED_ROLES.REVIEWER,
        passwordHash: await hashPassword(passwords.REVIEWER, BCRYPT_ROUNDS),
        isActive: true,
      },
      {
        email: emails.SALES,
        name: 'Sales',
        role: SEED_ROLES.SALES,
        passwordHash: await hashPassword(passwords.SALES, BCRYPT_ROUNDS),
        isActive: true,
      },
    ];

    const userRepository = AppDataSource.getRepository(User);
    await userRepository.upsert(users, ['email']);

    for (const user of users) {
      console.log(`seeded ${user.email} (role=${user.role})`);
    }
  } finally {
    await AppDataSource.destroy();
  }
}

function readSeedPasswords() {
  const passwords: Record<string, string> = {};
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const [role, envVar] of Object.entries(SEED_PASSWORD_ENV_VARS)) {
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
    passwords[role] = value;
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

  return passwords as {
    ADMIN: string;
    REVIEWER: string;
    SALES: string;
  };
}

function readSeedEmails() {
  const emails: Record<string, string> = {};
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const [role, envVar] of Object.entries(SEED_EMAIL_ENV_VARS)) {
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
    emails[role] = value.trim().toLowerCase();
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

  return emails as {
    ADMIN: string;
    REVIEWER: string;
    SALES: string;
  };
}

void main().catch((error) => {
  console.error(
    `Seed failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
