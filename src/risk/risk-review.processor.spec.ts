import { Job, UnrecoverableError } from 'bullmq';
import { RiskReviewProcessor } from './risk-review.processor';
import { RiskReviewsRepository } from './risk-review.repository';
import type {
  RiskAssessmentInput,
  RiskAssessmentResult,
  RiskProvider,
} from './providers/risk-provider.interface';

const APPLICATION_ID = '53088cc9-4e37-4cd2-86eb-06356fb5a149';
const SUBMISSION_VERSION = 1;

function fakeJob(
  data: unknown,
  overrides: { attemptsMade?: number; attempts?: number } = {},
): Job {
  return {
    data,
    opts: { attempts: overrides.attempts ?? 3 },
    attemptsMade: overrides.attemptsMade ?? 0,
  } as unknown as Job;
}

describe('RiskReviewProcessor', () => {
  let assess: jest.Mock<Promise<RiskAssessmentResult>, [RiskAssessmentInput]>;
  let completePending: jest.Mock;
  let failPending: jest.Mock;
  let processor: RiskReviewProcessor;

  beforeEach(() => {
    assess = jest.fn();
    completePending = jest.fn();
    failPending = jest.fn();
    processor = new RiskReviewProcessor(
      { assess } as unknown as RiskProvider,
      { completePending, failPending } as unknown as RiskReviewsRepository,
    );
  });

  it('completes pending review with provider outcome', async () => {
    assess.mockResolvedValue({ outcome: 'FLAGGED' });
    completePending.mockResolvedValue(true);

    await processor.process(
      fakeJob({
        applicationId: APPLICATION_ID,
        submissionVersion: SUBMISSION_VERSION,
      }),
    );

    expect(assess).toHaveBeenCalledWith({
      applicationId: APPLICATION_ID,
      submissionVersion: SUBMISSION_VERSION,
    });
    expect(completePending).toHaveBeenCalledWith(
      APPLICATION_ID,
      SUBMISSION_VERSION,
      { outcome: 'FLAGGED' },
    );
    expect(failPending).not.toHaveBeenCalled();
  });

  it('returns without failure handling when review is already finalized', async () => {
    assess.mockResolvedValue({ outcome: 'PASSED' });
    completePending.mockResolvedValue(false);

    await expect(
      processor.process(
        fakeJob({
          applicationId: APPLICATION_ID,
          submissionVersion: SUBMISSION_VERSION,
        }),
      ),
    ).resolves.toBeUndefined();

    expect(completePending).toHaveBeenCalledTimes(1);
    expect(failPending).not.toHaveBeenCalled();
  });

  it.each([0, 1])(
    'rethrows on attempt %i without calling failPending before the final attempt',
    async (attemptsMade) => {
      const error = new Error('transient provider failure');
      assess.mockRejectedValue(error);

      await expect(
        processor.process(
          fakeJob(
            {
              applicationId: APPLICATION_ID,
              submissionVersion: SUBMISSION_VERSION,
            },
            { attemptsMade, attempts: 3 },
          ),
        ),
      ).rejects.toBe(error);

      expect(completePending).not.toHaveBeenCalled();
      expect(failPending).not.toHaveBeenCalled();
    },
  );

  it('marks FAILED with a sanitized message on the final attempt and rethrows', async () => {
    const error = new Error(
      'provider failed for jane@example.com with token=secret',
    );
    assess.mockRejectedValue(error);
    failPending.mockResolvedValue(true);

    await expect(
      processor.process(
        fakeJob(
          {
            applicationId: APPLICATION_ID,
            submissionVersion: SUBMISSION_VERSION,
          },
          { attemptsMade: 2, attempts: 3 },
        ),
      ),
    ).rejects.toBe(error);

    expect(failPending).toHaveBeenCalledTimes(1);
    expect(failPending).toHaveBeenCalledWith(
      APPLICATION_ID,
      SUBMISSION_VERSION,
      'Risk provider assessment failed',
    );
    expect(completePending).not.toHaveBeenCalled();
  });

  it.each([
    null,
    'not-an-object',
    { applicationId: 'not-a-uuid', submissionVersion: 1 },
    { applicationId: APPLICATION_ID, submissionVersion: 0 },
    { applicationId: APPLICATION_ID, submissionVersion: 1.5 },
    { applicationId: APPLICATION_ID, submissionVersion: '1' },
  ])(
    'rejects malformed payload %p without provider or DB calls',
    async (data) => {
      await expect(processor.process(fakeJob(data))).rejects.toBeInstanceOf(
        UnrecoverableError,
      );

      expect(assess).not.toHaveBeenCalled();
      expect(completePending).not.toHaveBeenCalled();
      expect(failPending).not.toHaveBeenCalled();
    },
  );
});
