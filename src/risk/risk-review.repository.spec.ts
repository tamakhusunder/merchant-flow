import { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditAction, AuditLog } from '../database/entities/audit-log.entity';
import {
  RiskReview,
  RiskReviewStatus,
} from '../database/entities/risk-review.entity';
import { RiskReviewsRepository } from './risk-review.repository';

const APPLICATION_ID = '53088cc9-4e37-4cd2-86eb-06356fb5a149';
const SUBMISSION_VERSION = 1;

describe('RiskReviewsRepository', () => {
  let manager: {
    createQueryBuilder: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    getRepository: jest.Mock;
  };
  let builder: {
    update: jest.Mock;
    set: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    execute: jest.Mock;
  };
  let riskReviewRepo: { create: jest.Mock; save: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let repository: RiskReviewsRepository;

  beforeEach(() => {
    builder = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn(),
    };
    manager = {
      createQueryBuilder: jest.fn().mockReturnValue(builder),
      create: jest.fn((_entity, data) => data),
      save: jest.fn(),
      getRepository: jest.fn(),
    };
    riskReviewRepo = {
      create: jest.fn((data) => data),
      save: jest.fn(),
    };
    manager.getRepository.mockReturnValue(riskReviewRepo);
    dataSource = {
      transaction: jest.fn((work: (m: EntityManager) => Promise<unknown>) =>
        work(manager as unknown as EntityManager),
      ),
    };
    repository = new RiskReviewsRepository(
      riskReviewRepo as unknown as Repository<RiskReview>,
      dataSource as unknown as DataSource,
    );
  });

  it('inserts a PENDING row using the supplied transaction manager', async () => {
    await repository.insertPending(
      APPLICATION_ID,
      SUBMISSION_VERSION,
      manager as unknown as EntityManager,
    );

    expect(manager.getRepository).toHaveBeenCalledWith(RiskReview);
    expect(riskReviewRepo.create).toHaveBeenCalledWith({
      application: { id: APPLICATION_ID },
      submissionVersion: SUBMISSION_VERSION,
      status: RiskReviewStatus.PENDING,
      result: {},
      errorMessage: null,
      completedAt: null,
    });
    expect(riskReviewRepo.save).toHaveBeenCalledTimes(1);
  });

  it('completePending conditionally updates PENDING and inserts one audit row', async () => {
    builder.execute.mockResolvedValue({ affected: 1 });
    manager.save.mockResolvedValue({});

    const changed = await repository.completePending(
      APPLICATION_ID,
      SUBMISSION_VERSION,
      { outcome: 'PASSED' },
    );

    expect(changed).toBe(true);
    expect(builder.update).toHaveBeenCalledWith(RiskReview);
    expect(builder.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: RiskReviewStatus.COMPLETED,
        result: { outcome: 'PASSED' },
        errorMessage: null,
      }),
    );
    expect(builder.where).toHaveBeenCalledWith(
      'application_id = :applicationId',
      { applicationId: APPLICATION_ID },
    );
    expect(builder.andWhere).toHaveBeenCalledWith(
      'submission_version = :submissionVersion',
      { submissionVersion: SUBMISSION_VERSION },
    );
    expect(builder.andWhere).toHaveBeenCalledWith('status = :pending', {
      pending: RiskReviewStatus.PENDING,
    });
    expect(manager.create).toHaveBeenCalledWith(AuditLog, {
      application: { id: APPLICATION_ID },
      actor: null,
      action: AuditAction.RISK_RESULT,
      metadata: { submissionVersion: SUBMISSION_VERSION, outcome: 'PASSED' },
    });
    expect(manager.save).toHaveBeenCalledTimes(1);
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('completePending inserts no audit row when no PENDING row changed', async () => {
    builder.execute.mockResolvedValue({ affected: 0 });

    const changed = await repository.completePending(
      APPLICATION_ID,
      SUBMISSION_VERSION,
      { outcome: 'FLAGGED' },
    );

    expect(changed).toBe(false);
    expect(manager.create).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('completePending propagates an audit insert failure inside the transaction', async () => {
    builder.execute.mockResolvedValue({ affected: 1 });
    const error = new Error('audit insert failed');
    manager.save.mockRejectedValue(error);

    await expect(
      repository.completePending(APPLICATION_ID, SUBMISSION_VERSION, {
        outcome: 'PASSED',
      }),
    ).rejects.toBe(error);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(manager.createQueryBuilder).toHaveBeenCalledTimes(1);
    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.RISK_RESULT }),
    );
  });

  it('failPending conditionally updates PENDING with a sanitized message and no audit', async () => {
    builder.execute.mockResolvedValue({ affected: 1 });

    const changed = await repository.failPending(
      APPLICATION_ID,
      SUBMISSION_VERSION,
      'line one\nline two ' + 'x'.repeat(300),
    );

    expect(changed).toBe(true);
    expect(builder.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: RiskReviewStatus.FAILED,
        errorMessage: expect.stringMatching(/^line one line two x+$/),
      }),
    );
    const setPayload = builder.set.mock.calls[0][0] as {
      errorMessage: string;
    };
    expect(setPayload.errorMessage.length).toBe(200);
    expect(builder.where).toHaveBeenCalledWith(
      'application_id = :applicationId',
      { applicationId: APPLICATION_ID },
    );
    expect(builder.andWhere).toHaveBeenCalledWith('status = :pending', {
      pending: RiskReviewStatus.PENDING,
    });
    expect(manager.create).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('failPending returns false when no PENDING row changed', async () => {
    builder.execute.mockResolvedValue({ affected: 0 });

    const changed = await repository.failPending(
      APPLICATION_ID,
      SUBMISSION_VERSION,
      'failed',
    );

    expect(changed).toBe(false);
    expect(manager.create).not.toHaveBeenCalled();
  });
});
