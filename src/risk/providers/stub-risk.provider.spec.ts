import {
  StubRiskProvider,
  deterministicRiskOutcome,
} from './stub-risk.provider';

describe('StubRiskProvider', () => {
  const provider = new StubRiskProvider();

  it('returns the same outcome for the same applicationId', async () => {
    const applicationId = '53088cc9-4e37-4cd2-86eb-06356fb5a149';

    const first = await provider.assess({
      applicationId,
      submissionVersion: 1,
    });
    const second = await provider.assess({
      applicationId,
      submissionVersion: 1,
    });

    expect(first).toEqual(second);
    expect(first.outcome).toBe(deterministicRiskOutcome(applicationId));
  });

  it('can reach both PASSED and FLAGGED outcomes', () => {
    const passedId = '00000000-0000-4000-8000-000000000000';
    const flaggedId = '00000000-0000-4000-8000-000000000001';

    expect(deterministicRiskOutcome(passedId)).toBe('PASSED');
    expect(deterministicRiskOutcome(flaggedId)).toBe('FLAGGED');
  });

  it('returns only outcome and does not mutate input', async () => {
    const input = Object.freeze({
      applicationId: '53088cc9-4e37-4cd2-86eb-06356fb5a149',
      submissionVersion: 2,
    });

    const result = await provider.assess(input);

    expect(Object.keys(result)).toEqual(['outcome']);
    expect(input).toEqual({
      applicationId: '53088cc9-4e37-4cd2-86eb-06356fb5a149',
      submissionVersion: 2,
    });
  });
});
