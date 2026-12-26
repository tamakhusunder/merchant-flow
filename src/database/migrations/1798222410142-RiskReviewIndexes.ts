import { MigrationInterface, QueryRunner } from 'typeorm';

export class RiskReviewIndexes1798222410142 implements MigrationInterface {
  name = 'RiskReviewIndexes1798222410142';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "idx_risk_reviews_status_created_at" ON "risk_reviews" ("status", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."idx_risk_reviews_status_created_at"`,
    );
  }
}
