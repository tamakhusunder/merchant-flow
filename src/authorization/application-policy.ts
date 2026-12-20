import { Injectable } from '@nestjs/common';
import { ApiException, ErrorCode } from '../common/errors/api.exception';
import { UserRole } from '../database/entities/user.entity';

export interface Actor {
  sub: string;
  role: UserRole;
}

export interface ApplicationOwnership {
  createdById: string | null;
  assignedReviewerId: string | null;
}

/**
 * Single source of truth for application role/object authorization.
 *
 * Pure business rule: no database, no HTTP, no repository. A controller
 * instantiates it with the authenticated actor and the fetched
 * ownership row, then calls the `can*` / `assertCan*` methods.
 *
 * Matrix ("assigned only" means assignedReviewerId === actor.sub, even for
 * ADMIN):
 *
 * | action    | ADMIN       | REVIEWER    | SALES                    |
 * |-----------|-------------|-------------|--------------------------|
 * | list all  | yes         | yes         | no (filter by owner)     |
 * | create    | yes         | no          | yes                      |
 * | read      | any         | any         | own only                 |
 * | update    | any         | no          | own only                 |
 * | assign    | yes         | no          | no                       |
 * | decide    | assigned    | assigned    | no                       |
 */
@Injectable()
export class ApplicationPolicy {
  constructor(private readonly actor: Actor) {}

  canListAll(): boolean {
    return this.actor.role !== UserRole.SALES;
  }

  canCreate(): boolean {
    return (
      this.actor.role === UserRole.ADMIN || this.actor.role === UserRole.SALES
    );
  }

  canRead(ownership: ApplicationOwnership): boolean {
    if (this.actor.role === UserRole.ADMIN) {
      return true;
    }
    if (this.actor.role === UserRole.REVIEWER) {
      return true;
    }
    return ownership.createdById === this.actor.sub;
  }

  canUpdate(ownership: ApplicationOwnership): boolean {
    if (this.actor.role === UserRole.ADMIN) {
      return true;
    }
    if (this.actor.role === UserRole.REVIEWER) {
      return false;
    }
    return ownership.createdById === this.actor.sub;
  }

  canAssign(): boolean {
    return this.actor.role === UserRole.ADMIN;
  }

  canDecide(ownership: ApplicationOwnership): boolean {
    if (this.actor.role === UserRole.SALES) {
      return false;
    }
    // "Assigned only" applies to every role including ADMIN.
    return ownership.assignedReviewerId === this.actor.sub;
  }

  assertCanListAll(): void {
    if (!this.canListAll()) {
      throw forbidden();
    }
  }

  assertCanCreate(): void {
    if (!this.canCreate()) {
      throw forbidden();
    }
  }

  assertCanRead(ownership: ApplicationOwnership): void {
    if (!this.canRead(ownership)) {
      throw forbidden();
    }
  }

  assertCanUpdate(ownership: ApplicationOwnership): void {
    if (!this.canUpdate(ownership)) {
      throw forbidden();
    }
  }

  assertCanAssign(): void {
    if (!this.canAssign()) {
      throw forbidden();
    }
  }

  assertCanDecide(ownership: ApplicationOwnership): void {
    if (!this.canDecide(ownership)) {
      throw forbidden();
    }
  }
}

function forbidden(): ApiException {
  return new ApiException('Forbidden', 403, ErrorCode.FORBIDDEN);
}
