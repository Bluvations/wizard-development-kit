import pc from 'picocolors';
import {
  NormalizedSetup,
  SetupContext,
  SetupHook,
  SetupQuestion,
  SetupStep,
} from '../../../lib/setup-types';
import { evaluateCondition } from './conditions';
import { createSetupUi, printParagraphs, wrapText } from './format';
import { Prompter, SetupCancelled } from './prompter';

export interface RunSetupOptions {
  setup: NormalizedSetup;
  hook?: SetupHook;
  /** Context handed to hooks; `answers` inside it is replaced by a live snapshot. */
  ctx: Omit<SetupContext, 'answers'>;
  prompter: Prompter;
  /**
   * Answers supplied non-interactively (e.g. --answers file or previous
   * saved answers in add-module). Present keys are never prompted.
   */
  presets?: Record<string, unknown>;
  /**
   * Values used as prompt defaults only (e.g. existing answers in
   * `configure`). Precedence: initialDefaults > hook defaults > recommended
   * > question default.
   */
  initialDefaults?: Record<string, unknown>;
  /** Accept computed defaults for anything not preset and skip the review. */
  yes?: boolean;
}

export interface RunSetupResult {
  /** Final answers keyed by propertyName (includes hook `set` values). */
  answers: Record<string, unknown>;
  /** propertyNames supplied by hooks, not by questions. */
  setKeys: string[];
}

interface AskOutcome {
  answered: boolean;
  value?: unknown;
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return pc.dim('(none)');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Show choice names instead of raw values where the question has choices. */
function displayValue(q: SetupQuestion, v: unknown): string {
  if (v === null || v === undefined) return formatValue(v);
  if (q.choices?.length) {
    const name = (x: unknown) => q.choices!.find((c) => c.value === x)?.name ?? String(x);
    if (Array.isArray(v)) return v.length ? v.map(name).join(', ') : pc.dim('(none selected)');
    return name(v);
  }
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return formatValue(v);
}

/**
 * Drive a normalized setup spec: step headers, intros, per-question help
 * and recommendations, conditions, hook calls, and the final review.
 * Returns null when the user cancels (nothing should be saved).
 */
export async function runSetup(opts: RunSetupOptions): Promise<RunSetupResult | null> {
  const { setup, hook, prompter } = opts;
  const presets = opts.presets ?? {};
  const initialDefaults = opts.initialDefaults ?? {};
  const ui = opts.ctx.ui ?? createSetupUi();
  const answers: Record<string, unknown> = { ...presets };
  const setKeys = new Set<string>();
  const ctx: SetupContext = Object.create(opts.ctx, {
    answers: { get: () => ({ ...answers }) },
  });

  const applySet = (set: Record<string, unknown> | undefined) => {
    for (const [k, v] of Object.entries(set ?? {})) {
      answers[k] = v;
      setKeys.add(k);
    }
  };

  const checkValidation = (q: SetupQuestion, value: unknown): string | true => {
    const v = q.validate;
    const empty = value === undefined || value === null || value === '';
    if (v?.required && empty) return v.message ?? 'A value is required';
    if (empty) return true;
    if (v?.pattern && !new RegExp(v.pattern).test(String(value))) {
      return v.message ?? `Must match ${v.pattern}`;
    }
    if (q.type === 'number' && typeof value === 'number') {
      if (v?.min !== undefined && value < v.min) return v.message ?? `Must be ≥ ${v.min}`;
      if (v?.max !== undefined && value > v.max) return v.message ?? `Must be ≤ ${v.max}`;
    }
    return true;
  };

  const askQuestion = async (
    q: SetupQuestion,
    stepDefaults: Record<string, unknown> | undefined,
    forcePrompt: boolean
  ): Promise<AskOutcome> => {
    if (!forcePrompt && Object.prototype.hasOwnProperty.call(answers, q.propertyName)) {
      return { answered: false };
    }
    if (!evaluateCondition(q.when, answers)) {
      answers[q.propertyName] = null;
      return { answered: true, value: null };
    }

    for (const h of q.help ?? []) console.log(pc.dim(`  ${wrapText(h)}`));
    if (q.recommended !== undefined && q.recommendedReason) {
      console.log(pc.yellow(`  ★ Recommended: ${displayValue(q, q.recommended)} — ${q.recommendedReason}`));
    }

    const computed =
      initialDefaults[q.propertyName] !== undefined
        ? initialDefaults[q.propertyName]
        : stepDefaults?.[q.propertyName] !== undefined
          ? stepDefaults[q.propertyName]
          : q.recommended !== undefined
            ? q.recommended
            : q.default;

    if (opts.yes) {
      const v = computed === undefined ? null : computed;
      const check = checkValidation(q, v);
      if (check !== true) {
        throw new Error(`"${q.propertyName}": ${check} (no answer supplied)`);
      }
      answers[q.propertyName] = v;
      return { answered: true, value: v };
    }

    // Interactive prompt.
    const isRecommended = (value: unknown) =>
      Array.isArray(q.recommended) ? q.recommended.includes(value) : q.recommended !== undefined && value === q.recommended;
    const choices = q.choices?.map((c) => ({
      ...c,
      name: isRecommended(c.value) ? `${c.name} ${pc.yellow('★')}` : c.name,
    }));
    const starredInitial =
      computed === undefined
        ? undefined
        : q.type === 'json' && typeof computed === 'object'
          ? JSON.stringify(computed)
          : computed;

    for (;;) {
      const raw = await prompter.ask({
        name: q.propertyName,
        type: q.type,
        message: q.message,
        initial: starredInitial,
        choices,
      });
      let value = raw;
      if (value === undefined) value = computed === undefined ? null : computed;
      if (q.type === 'json' && typeof value === 'string') {
        try {
          value = JSON.parse(value);
        } catch {
          ui.warn('Invalid JSON — please try again');
          continue;
        }
      }
      const syncCheck = checkValidation(q, value);
      if (syncCheck !== true) {
        ui.warn(String(syncCheck));
        continue;
      }
      if (hook?.validate) {
        let hookCheck: true | string = true;
        try {
          hookCheck = await hook.validate(q.propertyName, value, ctx);
        } catch (e) {
          ui.warn(`Hook validation failed: ${(e as Error).message}`);
          continue;
        }
        if (hookCheck !== true) {
          ui.warn(String(hookCheck));
          continue;
        }
      }
      answers[q.propertyName] = value;
      return { answered: true, value };
    }
  };

  const runStep = async (
    step: SetupStep,
    forcePrompt: boolean
  ): Promise<void> => {
    let stepDefaults: Record<string, unknown> | undefined;
    let skip = false;
    if (hook?.beforeStep) {
      let result: void | import('../../../lib/setup-types').HookBeforeStepResult | undefined;
      try {
        result = await hook.beforeStep(step.id, ctx);
      } catch (e) {
        ui.warn(`Hook error in step "${step.id}": ${(e as Error).message}`);
        const cont = opts.yes
          ? false
          : await prompter.ask({
              name: 'continue',
              type: 'confirm',
              message: 'Continue without this step?',
              initial: false,
            });
        if (!cont) throw new SetupCancelled();
        skip = true;
      }
      if (result) {
        if (result.skip) skip = true;
        applySet(result.set);
        stepDefaults = result.defaults;
        if (result.notes?.length) ui.note(`Notes for ${step.title}`, result.notes);
      }
    }
    for (const q of step.questions) {
      if (skip) {
        if (!Object.prototype.hasOwnProperty.call(answers, q.propertyName)) {
          answers[q.propertyName] = null;
        }
        continue;
      }
      if (forcePrompt) delete answers[q.propertyName];
      await askQuestion(q, stepDefaults, forcePrompt);
    }
  };

  printParagraphs(setup.intro);

  const declared = setup.steps.flatMap((s) => s.questions.map((q) => q.propertyName));
  const activeSteps: SetupStep[] = [];
  const nullStep = (s: SetupStep) => {
    for (const q of s.questions) {
      if (!Object.prototype.hasOwnProperty.call(answers, q.propertyName)) answers[q.propertyName] = null;
    }
  };

  // After editing a step, make later answers consistent with the new values:
  // questions whose condition no longer holds become null, and newly relevant
  // questions (currently null) are asked.
  const reconcileAfter = async (edited: SetupStep) => {
    for (const s of setup.steps.slice(setup.steps.indexOf(edited) + 1)) {
      if (!evaluateCondition(s.when, answers)) {
        for (const q of s.questions) answers[q.propertyName] = null;
        continue;
      }
      for (const q of s.questions) {
        if (!evaluateCondition(q.when, answers)) answers[q.propertyName] = null;
        else if (answers[q.propertyName] === null) {
          delete answers[q.propertyName];
          await askQuestion(q, undefined, false);
        }
      }
      if (!activeSteps.includes(s)) activeSteps.push(s);
    }
  };

  try {
    // Step conditions are evaluated when the step is reached, so they can depend on earlier answers.
    for (let i = 0; i < setup.steps.length; i++) {
      const step = setup.steps[i];
      if (!evaluateCondition(step.when, answers)) {
        nullStep(step);
        continue;
      }
      activeSteps.push(step);
      console.log();
      console.log(pc.bold(pc.cyan(`Step ${i + 1} of ${setup.steps.length} · ${step.title}`)));
      printParagraphs(step.intro);
      await runStep(step, false);
    }

    if (hook?.afterSetup) {
      try {
        const res = await hook.afterSetup(ctx);
        applySet(res?.set);
      } catch (e) {
        ui.warn(`afterSetup hook failed: ${(e as Error).message}`);
      }
    }

    for (const p of declared) {
      if (!Object.prototype.hasOwnProperty.call(answers, p)) answers[p] = null;
    }

    // Review
    if (!opts.yes) {
      for (;;) {
        console.log();
        console.log(pc.bold(pc.cyan('Review')));
        for (const step of setup.steps) {
          const rows: [string, string][] = step.questions
            .filter((q) => answers[q.propertyName] !== null)
            .map((q) => [q.message, displayValue(q, answers[q.propertyName])]);
          if (rows.length === 0) continue;
          console.log(pc.dim(`  ${step.title}`));
          ui.table(rows);
        }
        const hookKeys = Object.keys(answers).filter(
          (k) => setKeys.has(k) && !declared.includes(k)
        );
        if (hookKeys.length > 0) {
          console.log(pc.dim('  Set by hook'));
          ui.table(hookKeys.map((k) => [k, formatValue(answers[k])]));
        }
        const action = await prompter.ask({
          name: 'review',
          type: 'select',
          message: 'Save these answers?',
          choices: [
            { name: 'Save', value: 'save' },
            { name: 'Edit a step', value: 'edit' },
            { name: 'Cancel (save nothing)', value: 'cancel' },
          ],
        });
        if (action === 'cancel' || action === undefined) return null;
        if (action === 'save') break;
        const stepId = await prompter.ask({
          name: 'step',
          type: 'select',
          message: 'Which step do you want to edit?',
          choices: activeSteps.map((s) => ({ name: s.title, value: s.id })),
        });
        const step = activeSteps.find((s) => s.id === stepId);
        if (step) {
          await runStep(step, true);
          await reconcileAfter(step);
        }
      }
    }

    return { answers, setKeys: [...setKeys] };
  } catch (e) {
    if (e instanceof SetupCancelled) return null;
    throw e;
  }
}
