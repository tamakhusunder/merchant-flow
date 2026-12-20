import { compare, hash } from 'bcryptjs';

/**
 * A valid bcrypt hash of a random value that is not stored anywhere. When an
 * email is unknown, login verifies against this hash so the response time
 * matches the wrong-password path and account existence cannot be inferred.
 */
export const DUMMY_HASH =
  '$2b$10$mBTKPHJeYRwT5GC/QgXQqedauIgWXQRw0VWZh/g2XhnmbWxh1enni';

export function hashPassword(plain: string, rounds: number): Promise<string> {
  return hash(plain, rounds);
}

/**
 * Returns false for a malformed hash instead of throwing, so a corrupted
 * stored value cannot turn an authentication failure into a 500.
 */
export async function verifyPassword(
  plain: string,
  passwordHash: string,
): Promise<boolean> {
  try {
    return await compare(plain, passwordHash);
  } catch {
    return false;
  }
}
