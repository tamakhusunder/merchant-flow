const REQUIRED_VARIABLES = [
  'DB_HOST',
  'DB_USER',
  'DB_PASSWORD',
  'DB_NAME',
  'REDIS_HOST',
  'JWT_SECRET',
] as const;

const PORT_VARIABLES = ['DB_PORT', 'REDIS_PORT'] as const;

const DEFAULT_VALUES = {
  PORT: '4000',
  JWT_EXPIRES_IN: '1h',
} as const;

const MIN_JWT_SECRET_LENGTH = 32;

/**
 * Validates the environment at boot. Error messages name the offending
 * variables but never include their values, so secrets cannot leak into logs.
 */
export function validateEnv(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const validated: Record<string, unknown> = { ...config };
  const errors: string[] = [];

  for (const [key, value] of Object.entries(DEFAULT_VALUES)) {
    if (!isNonEmptyString(validated[key])) {
      validated[key] = value;
    }
  }

  for (const key of REQUIRED_VARIABLES) {
    if (!isNonEmptyString(validated[key])) {
      errors.push(`Missing required environment variable: ${key}`);
    }
  }

  for (const key of PORT_VARIABLES) {
    if (!isValidPort(validated[key])) {
      errors.push(`${key} must be an integer between 1 and 65535`);
    }
  }

  const jwtSecret = validated.JWT_SECRET;
  if (isNonEmptyString(jwtSecret) && jwtSecret.length < MIN_JWT_SECRET_LENGTH) {
    errors.push(
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long`,
    );
  }

  if (errors.length > 0) {
    throw new Error(`Environment validation failed:\n- ${errors.join('\n- ')}`);
  }

  return validated;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidPort(value: unknown): boolean {
  const port =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : Number.NaN;

  return Number.isInteger(port) && port >= 1 && port <= 65535;
}
