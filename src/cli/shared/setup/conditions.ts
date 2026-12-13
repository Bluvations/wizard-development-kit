import { SetupCondition } from '../../../lib/setup-types';

/**
 * Evaluate a setup condition against the answers collected so far.
 * Unknown properties read as undefined, which makes equals/in/includes
 * false and a bare `truthy` check false.
 */
export function evaluateCondition(
  cond: SetupCondition | undefined,
  answers: Record<string, unknown>
): boolean {
  if (!cond) return true;
  if (cond.all) return cond.all.every((c) => evaluateCondition(c, answers));
  if (cond.any) return cond.any.some((c) => evaluateCondition(c, answers));

  const value = cond.property !== undefined ? answers[cond.property] : undefined;
  let matched = false;
  let result = true;
  const check = (pass: boolean) => {
    matched = true;
    result = result && pass;
  };

  if (cond.equals !== undefined) check(value === cond.equals);
  if (cond.notEquals !== undefined) check(value !== cond.notEquals);
  if (cond.in !== undefined) check(cond.in.includes(value));
  if (cond.includes !== undefined)
    check(Array.isArray(value) && value.includes(cond.includes));
  if (cond.truthy !== undefined) check(Boolean(value) === cond.truthy);
  if (!matched) {
    // Bare { property } with no operator means "is truthy".
    result = Boolean(value);
  }
  return result;
}
