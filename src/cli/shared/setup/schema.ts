import {
  NormalizedSetup,
  SetupCondition,
  SetupQuestion,
  SetupSpec,
  SetupStep,
} from '../../../lib/setup-types';
import { ModuleConfig } from '../project';

export const SETUP_QUESTION_TYPES = [
  'select',
  'multiselect',
  'boolean',
  'text',
  'number',
  'json',
] as const;

/**
 * Normalize a module-config.json setup definition.
 * v2 "setup" blocks pass through; legacy flat `setupQuestions` become a
 * single step titled "Module setup" so old modules keep working.
 */
export function normalizeSetup(moduleConfig: ModuleConfig): NormalizedSetup {
  const spec = moduleConfig.setup as SetupSpec | undefined;
  if (spec) {
    return {
      intro: spec.intro,
      hook: spec.hook,
      steps: spec.steps ?? [],
    };
  }
  const legacy = moduleConfig.setupQuestions ?? [];
  if (legacy.length === 0) {
    return { steps: [] };
  }
  const questions: SetupQuestion[] = legacy.map((q) => ({
    propertyName: q.propertyName,
    type:
      q.type === 'string'
        ? 'text'
        : (q.type as SetupQuestion['type']),
    message: q.message,
    default: q.default,
    choices: q.choices,
  }));
  return { steps: [{ id: 'setup', title: 'Module setup', questions }] };
}

function conditionProperties(cond: SetupCondition | undefined, out: string[]): void {
  if (!cond) return;
  if (cond.property) out.push(cond.property);
  for (const c of cond.all ?? []) conditionProperties(c, out);
  for (const c of cond.any ?? []) conditionProperties(c, out);
}

/**
 * Static validation of a normalized setup. Returns human-readable errors;
 * an empty list means the schema is usable.
 */
export function validateSetupSchema(setup: NormalizedSetup): string[] {
  const errors: string[] = [];
  const propOwners = new Map<string, string>();
  const stepIds = new Set<string>();

  for (const step of setup.steps) {
    if (!step.id) errors.push('A step is missing its "id"');
    else if (stepIds.has(step.id)) errors.push(`Duplicate step id "${step.id}"`);
    stepIds.add(step.id);
    if (!step.title) errors.push(`Step "${step.id ?? '?'}" is missing its "title"`);

    for (const q of step.questions ?? []) {
      const where = `step "${step.id}" question "${q.propertyName ?? '?'}"`;
      if (!q.propertyName) {
        errors.push(`A question in step "${step.id}" is missing "propertyName"`);
      } else if (propOwners.has(q.propertyName)) {
        errors.push(
          `Duplicate propertyName "${q.propertyName}" (in "${propOwners.get(q.propertyName)}" and "${step.id}")`
        );
      } else {
        propOwners.set(q.propertyName, step.id);
      }
      if (!q.type || !SETUP_QUESTION_TYPES.includes(q.type)) {
        errors.push(`${where}: unknown type "${q.type}"`);
      }
      if (!q.message) errors.push(`${where}: missing "message"`);
      if ((q.type === 'select' || q.type === 'multiselect') && !(q.choices?.length)) {
        errors.push(`${where}: ${q.type} requires non-empty "choices"`);
      }
      const recommendedValues =
        q.type === 'multiselect' && Array.isArray(q.recommended) ? q.recommended : [q.recommended];
      if (
        q.recommended !== undefined &&
        q.choices?.length &&
        recommendedValues.some((r) => !q.choices!.some((c) => c.value === r))
      ) {
        errors.push(`${where}: recommended value is not among its choices`);
      }
      if (q.validate?.pattern) {
        try {
          new RegExp(q.validate.pattern);
        } catch {
          errors.push(`${where}: invalid validate.pattern "${q.validate.pattern}"`);
        }
      }
    }
  }

  // Conditions must reference known properties (declared questions).
  const known = new Set(propOwners.keys());
  const checkConds = (conds: (SetupCondition | undefined)[], where: string) => {
    const props: string[] = [];
    for (const c of conds) conditionProperties(c, props);
    for (const p of props) {
      if (!known.has(p)) errors.push(`${where}: condition references unknown property "${p}"`);
    }
  };
  for (const step of setup.steps) {
    checkConds([step.when], `step "${step.id}"`);
    for (const q of step.questions ?? []) {
      checkConds([q.when], `question "${q.propertyName}"`);
    }
  }
  return errors;
}
