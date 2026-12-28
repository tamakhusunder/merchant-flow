export const RISK_PROVIDER = 'RISK_PROVIDER';

export type RiskOutcome = 'PASSED' | 'FLAGGED';

export interface RiskAssessmentInput {
  applicationId: string;
  submissionVersion: number;
}

export interface RiskAssessmentResult {
  outcome: RiskOutcome;
}

export interface RiskProvider {
  assess(input: RiskAssessmentInput): Promise<RiskAssessmentResult>;
}
