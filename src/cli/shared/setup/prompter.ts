import prompts from 'prompts';
import { SetupChoice, SetupQuestionType } from '../../../lib/setup-types';

export interface PromptItem {
  name: string;
  type: SetupQuestionType | 'confirm';
  message: string;
  initial?: unknown;
  choices?: SetupChoice[];
}

/** Thrown when the user cancels a prompt (Ctrl+C / Esc). */
export class SetupCancelled extends Error {
  constructor() {
    super('Setup cancelled');
    this.name = 'SetupCancelled';
  }
}

/**
 * Injectable prompt surface — one question at a time so the runner can
 * print help text and recommendations between prompts. Tests substitute a
 * fake that returns queued answers.
 */
export interface Prompter {
  ask(item: PromptItem): Promise<unknown>;
}

function toPromptsType(item: PromptItem): prompts.PromptObject['type'] {
  switch (item.type) {
    case 'select':
      return 'select';
    case 'multiselect':
      return 'multiselect';
    case 'boolean':
      return 'confirm';
    case 'confirm':
      return 'confirm';
    case 'number':
      return 'number';
    case 'text':
    case 'json':
      return 'text';
    default:
      return null;
  }
}

export class PromptsPrompter implements Prompter {
  async ask(item: PromptItem): Promise<unknown> {
    // prompts wants an index for select defaults and per-choice `selected` for multiselect.
    const selectedValues = item.type === 'multiselect' && Array.isArray(item.initial) ? item.initial : [];
    const initial =
      item.type === 'select'
        ? Math.max(0, item.choices?.findIndex((c) => c.value === item.initial) ?? 0)
        : item.type === 'multiselect'
          ? undefined
          : item.initial;
    const res = await prompts(
      {
        type: toPromptsType(item),
        name: 'value',
        message: item.message,
        initial: initial as string | number | boolean | undefined,
        instructions: false,
        hint: item.type === 'multiselect' ? 'space to toggle, enter to confirm' : undefined,
        choices: item.choices?.map((c) => ({
          title: c.name,
          value: c.value as string | number | boolean,
          description: c.description,
          selected: selectedValues.includes(c.value),
        })),
      },
      {
        onCancel: () => {
          throw new SetupCancelled();
        },
      }
    );
    return res.value;
  }
}

/**
 * Prompter for tests and for `script`-driven demos: returns queued answers
 * in order. `defaults` supplies a value when the queue is exhausted
 * (used for non-interactive runs).
 */
export class FakePrompter implements Prompter {
  readonly asked: PromptItem[] = [];
  private queue: unknown[];

  constructor(answers: unknown[] = []) {
    this.queue = [...answers];
  }

  async ask(item: PromptItem): Promise<unknown> {
    this.asked.push(item);
    if (this.queue.length === 0) {
      throw new SetupCancelled();
    }
    return this.queue.shift();
  }
}
