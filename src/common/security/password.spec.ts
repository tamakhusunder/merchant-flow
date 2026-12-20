import { DUMMY_HASH, hashPassword, verifyPassword } from './password';

const ROUNDS = 4;
const PASSWORD = 'correct horse battery staple';

describe('password hashing', () => {
  it('hashes to a bcrypt value that differs from the plaintext', async () => {
    const passwordHash = await hashPassword(PASSWORD, ROUNDS);

    expect(passwordHash).not.toBe(PASSWORD);
    expect(passwordHash).toMatch(/^\$2[aby]\$\d{2}\$/);
    expect(passwordHash).toHaveLength(60);
  });

  it('verifies the correct password', async () => {
    const passwordHash = await hashPassword(PASSWORD, ROUNDS);

    await expect(verifyPassword(PASSWORD, passwordHash)).resolves.toBe(true);
  });

  it('rejects a wrong password', async () => {
    const passwordHash = await hashPassword(PASSWORD, ROUNDS);

    await expect(verifyPassword('wrong password', passwordHash)).resolves.toBe(
      false,
    );
  });

  it('salts hashes so the same password hashes differently', async () => {
    const first = await hashPassword(PASSWORD, ROUNDS);
    const second = await hashPassword(PASSWORD, ROUNDS);

    expect(first).not.toBe(second);
    await expect(verifyPassword(PASSWORD, second)).resolves.toBe(true);
  });

  it.each(['', 'not-a-hash', '$2b$10$too-short'])(
    'returns false for malformed hash %p',
    async (malformedHash) => {
      await expect(verifyPassword(PASSWORD, malformedHash)).resolves.toBe(
        false,
      );
    },
  );

  it('uses a valid dummy hash that no password matches', async () => {
    expect(DUMMY_HASH).toMatch(/^\$2[aby]\$\d{2}\$/);
    await expect(verifyPassword(PASSWORD, DUMMY_HASH)).resolves.toBe(false);
    await expect(verifyPassword('anything else', DUMMY_HASH)).resolves.toBe(
      false,
    );
  });
});
