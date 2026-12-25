import { MigrationInterface, QueryRunner } from 'typeorm';

export class ApplicationIndexes1797870666225 implements MigrationInterface {
  name = 'ApplicationIndexes1797870666225';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "idx_merchant_applications_assigned_reviewer_id" ON "merchant_applications"  ("assigned_reviewer_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_merchant_applications_created_by_status" ON "merchant_applications"  ("created_by", "status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_merchant_applications_status_created_at" ON "merchant_applications"  ("status", "created_at") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."idx_merchant_applications_status_created_at"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_merchant_applications_created_by_status"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."idx_merchant_applications_assigned_reviewer_id"`,
    );
  }
}
