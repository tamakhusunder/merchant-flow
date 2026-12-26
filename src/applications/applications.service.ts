import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationPolicy,
  type Actor,
} from '../authorization/application-policy';
import { UsersService } from '../users/users.service';
import {
  ApplicationStatus,
  ApplicationDecision,
} from '../database/entities/merchant-application.entity';
import { UserRole } from '../database/entities/user.entity';
import { CreateApplicationDto } from './dto/create-application.dto';
import { UpdateApplicationDto } from './dto/update-application.dto';
import { ListApplicationsQueryDto } from './dto/list-applications-query.dto';
import { AssignApplicationDto } from './dto/assign-application.dto';
import { DecisionDto } from './dto/decision.dto';
import { ApplicationResponseDto } from './dto/application-response.dto';
import { toApplicationResponse } from './mappers/application-response.mapper';
import { ApplicationsRepository } from './applications.repository';
import { RiskService } from '../risk/risk.service';
import {
  assertEditable,
  assertTransition,
} from './application-status.transitions';

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly appRepository: ApplicationsRepository,
    @Inject(ApplicationPolicy)
    private readonly applicationPolicyClass: new (
      actor: Actor,
    ) => ApplicationPolicy,
    private readonly usersService: UsersService,
    private readonly riskService: RiskService,
  ) {}

  async create(
    actor: Actor,
    dto: CreateApplicationDto,
  ): Promise<ApplicationResponseDto> {
    const policy = new this.applicationPolicyClass(actor);
    policy.assertCanCreate();

    const saved = await this.appRepository.create({
      businessName: dto.businessName,
      registrationNumber: dto.registrationNumber,
      contactEmail: dto.contactEmail,
      status: ApplicationStatus.DRAFT,
      submissionVersion: 0,
      createdBy: { id: actor.sub },
      decision: null,
      decisionReason: null,
      assignedReviewer: null,
    });

    return toApplicationResponse(saved);
  }

  async findOne(actor: Actor, id: string): Promise<ApplicationResponseDto> {
    const app = await this.appRepository.findOneWithRelations({
      id,
      createdById: actor.role === UserRole.SALES ? actor.sub : undefined,
    });

    if (!app) {
      // SALES: do not distinguish missing from someone else's -> 403
      // ADMIN/REVIEWER: missing row -> 404
      if (actor.role === UserRole.SALES) {
        throw new ForbiddenException('Forbidden');
      }
      throw new NotFoundException('Application not found');
    }

    const policy = new this.applicationPolicyClass(actor);
    const ownership = {
      createdById: app.createdBy?.id ?? null,
      assignedReviewerId: app.assignedReviewer?.id ?? null,
    };
    policy.assertCanRead(ownership);

    return toApplicationResponse(app);
  }

  async list(
    actor: Actor,
    query: ListApplicationsQueryDto,
  ): Promise<{
    items: ApplicationResponseDto[];
    total: number;
    page: number;
    limit: number;
  }> {
    const policy = new this.applicationPolicyClass(actor);
    const canListAll = policy.canListAll();

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const [items, total] = await this.appRepository.findPaginated({
      status: query.status,
      createdById: canListAll ? undefined : actor.sub,
      page,
      limit,
    });

    return {
      items: items.map(toApplicationResponse),
      total,
      page,
      limit,
    };
  }

  async update(
    actor: Actor,
    id: string,
    dto: UpdateApplicationDto,
  ): Promise<ApplicationResponseDto> {
    // Reject an empty body before touching the database
    if (
      dto.status === undefined &&
      dto.businessName === undefined &&
      dto.registrationNumber === undefined &&
      dto.contactEmail === undefined
    ) {
      throw new BadRequestException(
        'Request body must contain at least one field',
      );
    }

    let submittedVersion: number | undefined;

    const updated = await this.appRepository.mutateLocked(
      id,
      async (app, manager) => {
        // SALES: already scoped by owner at lock time; belt-and-suspenders check.
        if (actor.role === UserRole.SALES && app.createdBy?.id !== actor.sub) {
          throw new ForbiddenException('Forbidden');
        }

        const policy = new this.applicationPolicyClass(actor);
        const ownership = {
          createdById: app.createdBy?.id ?? null,
          assignedReviewerId: app.assignedReviewer?.id ?? null,
        };
        policy.assertCanUpdate(ownership);

        // Editable only in DRAFT / NEEDS_INFO -> 409 otherwise
        assertEditable(app.status);

        if (dto.status !== undefined) {
          assertTransition(app.status, dto.status);
          if (dto.status === ApplicationStatus.SUBMITTED) {
            app.submissionVersion += 1;
            await this.riskService.createPendingReview(
              app.id,
              app.submissionVersion,
              manager,
            );
            submittedVersion = app.submissionVersion;
          }
          app.status = dto.status;
        }

        if (dto.businessName !== undefined) {
          app.businessName = dto.businessName;
        }
        if (dto.registrationNumber !== undefined) {
          app.registrationNumber = dto.registrationNumber;
        }
        if (dto.contactEmail !== undefined) {
          app.contactEmail = dto.contactEmail;
        }
      },
      actor.role === UserRole.SALES ? actor.sub : undefined,
    );

    if (!updated) {
      if (actor.role === UserRole.SALES) {
        throw new ForbiddenException('Forbidden');
      }
      throw new NotFoundException('Application not found');
    }

    if (submittedVersion !== undefined) {
      await this.riskService.enqueueReview(id, submittedVersion);
    }

    return toApplicationResponse(updated);
  }

  async assign(
    actor: Actor,
    id: string,
    dto: AssignApplicationDto,
  ): Promise<ApplicationResponseDto> {
    const policy = new this.applicationPolicyClass(actor);
    policy.assertCanAssign();

    const assigned = await this.appRepository.mutateLocked(id, async (app) => {
      // Only SUBMITTED applications can be assigned (moves to UNDER_REVIEW)
      assertTransition(app.status, ApplicationStatus.UNDER_REVIEW);

      const reviewer = await this.usersService.findActiveById(dto.reviewerId);
      if (!reviewer) {
        throw new NotFoundException('Reviewer not found');
      }

      // Assignable to an active REVIEWER or ADMIN
      if (
        reviewer.role !== UserRole.REVIEWER &&
        reviewer.role !== UserRole.ADMIN
      ) {
        throw new BadRequestException(
          'Only an active REVIEWER or ADMIN can be assigned',
        );
      }

      app.assignedReviewer = reviewer;
      app.status = ApplicationStatus.UNDER_REVIEW;
    });

    if (!assigned) {
      throw new NotFoundException('Application not found');
    }

    return toApplicationResponse(assigned);
  }

  async decide(
    actor: Actor,
    id: string,
    dto: DecisionDto,
  ): Promise<ApplicationResponseDto> {
    const policy = new this.applicationPolicyClass(actor);

    const decided = await this.appRepository.mutateLocked(id, (app) => {
      // Only the assigned reviewer can decide (applies to ADMIN too)
      if (app.assignedReviewer?.id !== actor.sub) {
        throw new ForbiddenException('Forbidden');
      }

      const ownership = {
        createdById: app.createdBy?.id ?? null,
        assignedReviewerId: app.assignedReviewer?.id ?? null,
      };
      policy.assertCanDecide(ownership);

      // Decision enum maps directly to the target status
      const targetStatus = dto.decision as unknown as ApplicationStatus;
      assertTransition(app.status, targetStatus);

      // Reason required for REJECTED and NEEDS_INFO (400 before DB check constraint)
      if (
        dto.decision === ApplicationDecision.REJECTED ||
        dto.decision === ApplicationDecision.NEEDS_INFO
      ) {
        if (!dto.decisionReason || dto.decisionReason.trim() === '') {
          throw new BadRequestException('Decision reason is required');
        }
      }

      app.decision = dto.decision;
      app.decisionReason =
        dto.decision && dto.decision === ApplicationDecision.APPROVED
          ? (dto.decisionReason?.trim() ?? null)
          : (dto.decisionReason?.trim() ?? null);
      app.status = targetStatus;
    });

    if (!decided) {
      // Do not leak existence on the decision endpoint -> 403
      throw new ForbiddenException('Forbidden');
    }

    return toApplicationResponse(decided);
  }
}
