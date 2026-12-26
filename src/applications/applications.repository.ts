import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  DeepPartial,
  EntityManager,
  FindOptionsWhere,
  Repository,
} from 'typeorm';
import {
  MerchantApplication,
  ApplicationStatus,
} from '../database/entities/merchant-application.entity';

export interface FindApplicationsPageParams {
  status?: ApplicationStatus;
  createdById?: string;
  page: number;
  limit: number;
}

@Injectable()
export class ApplicationsRepository {
  constructor(
    @InjectRepository(MerchantApplication)
    private readonly appRepo: Repository<MerchantApplication>,
    private readonly dataSource: DataSource,
  ) {}

  async create(
    data: DeepPartial<MerchantApplication>,
  ): Promise<MerchantApplication> {
    const saved = await this.appRepo.save(this.appRepo.create(data));
    const withRelations = await this.findOneWithRelations({ id: saved.id });
    return withRelations!;
  }

  findOneWithRelations(where: {
    id: string;
    createdById?: string;
  }): Promise<MerchantApplication | null> {
    const query: FindOptionsWhere<MerchantApplication> = { id: where.id };
    if (where.createdById) {
      query.createdBy = { id: where.createdById };
    }
    return this.appRepo.findOne({
      where: query,
      relations: { createdBy: true, assignedReviewer: true },
    });
  }

  findPaginated(
    params: FindApplicationsPageParams,
  ): Promise<[MerchantApplication[], number]> {
    const where: FindOptionsWhere<MerchantApplication> = {};
    if (params.status) {
      where.status = params.status;
    }
    if (params.createdById) {
      where.createdBy = { id: params.createdById };
    }
    return this.appRepo.findAndCount({
      where,
      relations: { createdBy: true, assignedReviewer: true },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (params.page - 1) * params.limit,
      take: params.limit,
    });
  }

  async mutateLocked(
    id: string,
    mutate: (
      app: MerchantApplication,
      manager: EntityManager,
    ) => void | Promise<void>,
    createdById?: string,
  ): Promise<MerchantApplication | null> {
    return this.dataSource.transaction(async (manager) => {
      const where: FindOptionsWhere<MerchantApplication> = { id };
      if (createdById) {
        where.createdBy = { id: createdById };
      }

      // Lock the bare row first (no relations) to avoid FOR UPDATE join issues.
      const locked = await manager.findOne(MerchantApplication, {
        where,
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        return null;
      }

      // Load relations now that the row lock is held (consistent read).
      const app = await manager.findOne(MerchantApplication, {
        where: { id },
        relations: { createdBy: true, assignedReviewer: true },
      });
      if (!app) {
        return null;
      }

      await mutate(app, manager);
      await manager.save(app);

      return manager.findOne(MerchantApplication, {
        where: { id },
        relations: { createdBy: true, assignedReviewer: true },
      });
    });
  }
}
