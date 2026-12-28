import { Injectable } from '@nestjs/common';
import {
  RiskAssessmentInput,
  RiskAssessmentResult,
  RiskOutcome,
  RiskProvider,
} from './risk-provider.interface';

export function deterministicRiskOutcome(applicationId: string): RiskOutcome {
  let sum = 0;
  for (const char of applicationId.toLowerCase()) {
    if (char >= '0' && char <= '9') {
      sum += char.charCodeAt(0) - 48;
    } else if (char >= 'a' && char <= 'f') {
      sum += char.charCodeAt(0) - 87;
    }
  }
  return sum % 2 === 0 ? 'PASSED' : 'FLAGGED';
}

@Injectable()
export class StubRiskProvider implements RiskProvider {
  // shortcut: stub KYB only; replace with an HTTP provider that has timeouts and retry classification when a real contract exists.
  assess(input: RiskAssessmentInput): Promise<RiskAssessmentResult> {
    return Promise.resolve({
      outcome: deterministicRiskOutcome(input.applicationId),
    });
  }
}
