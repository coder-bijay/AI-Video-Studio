import { HttpStatus } from '@nestjs/common';
import { resolveRules, type RuleLayerInput } from '@uvs/verification-core';
import { AppError } from './errors.js';

/**
 * Reject a layer that tries to weaken safety/verification relative to the layers before it.
 * Resolution would ignore such values anyway; rejecting makes the intent explicit to the user.
 */
export function assertNoWeakening(before: RuleLayerInput[], candidate: RuleLayerInput): void {
  const own = resolveRules([...before, candidate]).violations.filter(
    (v) => v.layer === candidate.label,
  );
  if (own.length) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'POLICY_WEAKENING_REJECTED',
      'These settings would weaken a mandatory safety or verification policy',
      own,
    );
  }
}
