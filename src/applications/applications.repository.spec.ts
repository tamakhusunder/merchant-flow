import { DataSource, EntityManager, Repository } from 'typeorm';
import { MerchantApplication } from '../database/entities/merchant-application.entity';
import { ApplicationsRepository } from './applications.repository';

describe('ApplicationsRepository.mutateLocked', () => {
  let manager: { findOne: jest.Mock; save: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let repository: ApplicationsRepository;

  beforeEach(() => {
    manager = { findOne: jest.fn(), save: jest.fn() };
    dataSource = {
      transaction: jest.fn((work: (m: EntityManager) => Promise<unknown>) =>
        work(manager as unknown as EntityManager),
      ),
    };
    repository = new ApplicationsRepository(
      {} as Repository<MerchantApplication>,
      dataSource as unknown as DataSource,
    );
  });

  it('locks the bare row, saves the mutation and reloads relations', async () => {
    const app = { id: 'app-1', businessName: 'Old' };
    const reloaded = {
      ...app,
      businessName: 'New',
      createdBy: { id: 'user-1' },
    };
    manager.findOne
      .mockResolvedValueOnce({ id: 'app-1' })
      .mockResolvedValueOnce(app)
      .mockResolvedValueOnce(reloaded);
    manager.save.mockResolvedValue(app);
    const mutate = jest.fn((target: MerchantApplication) => {
      target.businessName = 'New';
    });

    const result = await repository.mutateLocked('app-1', mutate, 'user-1');

    expect(result).toBe(reloaded);
    expect(manager.findOne).toHaveBeenNthCalledWith(1, MerchantApplication, {
      where: { id: 'app-1', createdBy: { id: 'user-1' } },
      lock: { mode: 'pessimistic_write' },
    });
    expect(mutate).toHaveBeenCalledWith(app, manager);
    expect(manager.save).toHaveBeenCalledWith(app);
    expect(manager.findOne).toHaveBeenNthCalledWith(3, MerchantApplication, {
      where: { id: 'app-1' },
      relations: { createdBy: true, assignedReviewer: true },
    });
  });

  it('returns null and skips mutation when lock finds no row', async () => {
    manager.findOne.mockResolvedValueOnce(null);
    const mutate = jest.fn();

    const result = await repository.mutateLocked('missing', mutate, 'user-1');

    expect(result).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('does not save when mutation throws', async () => {
    manager.findOne
      .mockResolvedValueOnce({ id: 'app-1' })
      .mockResolvedValueOnce({ id: 'app-1' });
    const error = new Error('forbidden');

    await expect(
      repository.mutateLocked('app-1', () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(manager.save).not.toHaveBeenCalled();
  });
});
