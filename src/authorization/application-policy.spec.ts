import { ErrorCode } from '../common/errors/api.exception';
import {
  ApplicationPolicy,
  Actor,
  ApplicationOwnership,
} from './application-policy';
import { UserRole } from '../database/entities/user.entity';

function actor(sub: string, role: UserRole): Actor {
  return { sub, role };
}

function ownership(
  createdById: string | null,
  assignedReviewerId: string | null,
): ApplicationOwnership {
  return { createdById, assignedReviewerId };
}

const ADMIN = actor('admin-id', UserRole.ADMIN);
const REVIEWER = actor('reviewer-id', UserRole.REVIEWER);
const SALES = actor('sales-id', UserRole.SALES);

describe('ApplicationPolicy', () => {
  describe('canListAll', () => {
    it.each([
      [ADMIN, true],
      [REVIEWER, true],
      [SALES, false],
    ])('%s can list all: %s', (a, expected) => {
      expect(new ApplicationPolicy(a).canListAll()).toBe(expected);
    });
  });

  describe('canCreate', () => {
    it.each([
      [ADMIN, true],
      [REVIEWER, false],
      [SALES, true],
    ])('%s can create: %s', (a, expected) => {
      expect(new ApplicationPolicy(a).canCreate()).toBe(expected);
    });
  });

  describe('canRead', () => {
    it('ADMIN can read any application', () => {
      const policy = new ApplicationPolicy(ADMIN);
      expect(policy.canRead(ownership('other-id', null))).toBe(true);
      expect(policy.canRead(ownership(null, null))).toBe(true);
    });

    it('REVIEWER can read any application', () => {
      const policy = new ApplicationPolicy(REVIEWER);
      expect(policy.canRead(ownership('other-id', null))).toBe(true);
      expect(policy.canRead(ownership(null, null))).toBe(true);
    });

    it.each([
      ['SALES owns it', ownership('sales-id', null), true],
      ['SALES does not own it', ownership('other-id', null), false],
      ['SALES, createdById is null', ownership(null, null), false],
    ])('SALES can read %s: %s', (_name, o, expected) => {
      expect(new ApplicationPolicy(SALES).canRead(o)).toBe(expected);
    });
  });

  describe('canUpdate', () => {
    it('ADMIN can update any application', () => {
      const policy = new ApplicationPolicy(ADMIN);
      expect(policy.canUpdate(ownership('other-id', null))).toBe(true);
      expect(policy.canUpdate(ownership(null, null))).toBe(true);
    });

    it('REVIEWER cannot update any application', () => {
      const policy = new ApplicationPolicy(REVIEWER);
      expect(policy.canUpdate(ownership('reviewer-id', null))).toBe(false);
      expect(policy.canUpdate(ownership(null, null))).toBe(false);
    });

    it.each([
      ['SALES owns it', ownership('sales-id', null), true],
      ['SALES does not own it', ownership('other-id', null), false],
      ['SALES, createdById is null', ownership(null, null), false],
    ])('SALES can update %s: %s', (_name, o, expected) => {
      expect(new ApplicationPolicy(SALES).canUpdate(o)).toBe(expected);
    });
  });

  describe('canAssign', () => {
    it.each([
      [ADMIN, true],
      [REVIEWER, false],
      [SALES, false],
    ])('%s can assign: %s', (a, expected) => {
      expect(new ApplicationPolicy(a).canAssign()).toBe(expected);
    });
  });

  describe('canDecide', () => {
    it.each([
      ['ADMIN is assigned', ownership(null, 'admin-id'), true],
      ['ADMIN is not assigned', ownership(null, 'other-id'), false],
      ['ADMIN, assignedReviewerId is null', ownership(null, null), false],
      ['REVIEWER is assigned', ownership(null, 'reviewer-id'), true],
      ['REVIEWER is not assigned', ownership(null, 'other-id'), false],
      ['REVIEWER, assignedReviewerId is null', ownership(null, null), false],
      ['SALES is assigned', ownership(null, 'sales-id'), false],
    ])('canDecide %s: %s', (_name, o, expected) => {
      const policy = new ApplicationPolicy(
        _name.startsWith('ADMIN')
          ? ADMIN
          : _name.startsWith('REVIEWER')
            ? REVIEWER
            : SALES,
      );
      expect(policy.canDecide(o)).toBe(expected);
    });
  });

  describe('assertCan* throws 403 FORBIDDEN', () => {
    it('assertCanListAll throws for SALES', () => {
      const policy = new ApplicationPolicy(SALES);
      expect(() => policy.assertCanListAll()).toThrow();
      try {
        policy.assertCanListAll();
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect((err as { getStatus?: () => number }).getStatus?.()).toBe(403);
        expect((err as { errorCode?: ErrorCode }).errorCode).toBe(
          ErrorCode.FORBIDDEN,
        );
      }
    });

    it('assertCanCreate throws for REVIEWER', () => {
      const policy = new ApplicationPolicy(REVIEWER);
      expect(() => policy.assertCanCreate()).toThrow();
      try {
        policy.assertCanCreate();
      } catch (err) {
        expect((err as { errorCode?: ErrorCode }).errorCode).toBe(
          ErrorCode.FORBIDDEN,
        );
      }
    });

    it('assertCanRead throws for SALES non-owner', () => {
      const policy = new ApplicationPolicy(SALES);
      expect(() => policy.assertCanRead(ownership('other-id', null))).toThrow(
        expect.objectContaining({ errorCode: ErrorCode.FORBIDDEN }),
      );
    });

    it('assertCanUpdate throws for REVIEWER', () => {
      const policy = new ApplicationPolicy(REVIEWER);
      expect(() =>
        policy.assertCanUpdate(ownership('reviewer-id', null)),
      ).toThrow(expect.objectContaining({ errorCode: ErrorCode.FORBIDDEN }));
    });

    it('assertCanAssign throws for REVIEWER and SALES', () => {
      expect(() => new ApplicationPolicy(REVIEWER).assertCanAssign()).toThrow(
        expect.objectContaining({ errorCode: ErrorCode.FORBIDDEN }),
      );
      expect(() => new ApplicationPolicy(SALES).assertCanAssign()).toThrow(
        expect.objectContaining({ errorCode: ErrorCode.FORBIDDEN }),
      );
    });

    it('assertCanDecide throws when not assigned (incl. ADMIN)', () => {
      expect(() =>
        new ApplicationPolicy(ADMIN).assertCanDecide(ownership(null, null)),
      ).toThrow(expect.objectContaining({ errorCode: ErrorCode.FORBIDDEN }));
      expect(() =>
        new ApplicationPolicy(REVIEWER).assertCanDecide(
          ownership(null, 'other-id'),
        ),
      ).toThrow(expect.objectContaining({ errorCode: ErrorCode.FORBIDDEN }));
      expect(() =>
        new ApplicationPolicy(SALES).assertCanDecide(
          ownership(null, 'sales-id'),
        ),
      ).toThrow(expect.objectContaining({ errorCode: ErrorCode.FORBIDDEN }));
    });

    it('assertCan* does not throw for allowed actions', () => {
      expect(() =>
        new ApplicationPolicy(ADMIN).assertCanListAll(),
      ).not.toThrow();
      expect(() =>
        new ApplicationPolicy(SALES).assertCanCreate(),
      ).not.toThrow();
      expect(() =>
        new ApplicationPolicy(ADMIN).assertCanRead(ownership('other-id', null)),
      ).not.toThrow();
      expect(() =>
        new ApplicationPolicy(SALES).assertCanRead(ownership('sales-id', null)),
      ).not.toThrow();
      expect(() =>
        new ApplicationPolicy(ADMIN).assertCanAssign(),
      ).not.toThrow();
      expect(() =>
        new ApplicationPolicy(REVIEWER).assertCanDecide(
          ownership(null, 'reviewer-id'),
        ),
      ).not.toThrow();
    });
  });
});
