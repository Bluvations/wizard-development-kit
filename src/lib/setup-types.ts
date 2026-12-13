/**
 * Guided-setup types shared between the WDK CLI and module authors.
 * Modules declare these in module-config.json under "setup" and implement
 * hooks in an ESM file (e.g. setup/hook.mjs).
 */

/** One option in a select/multiselect question. */
export interface SetupChoice {
  name: string;
  value: unknown;
  description?: string;
}

/**
 * A condition evaluated against answers given so far (including values
 * written by hooks via `set`). Unknown properties evaluate to falsy.
 */
export interface SetupCondition {
  property?: string;
  equals?: unknown;
  notEquals?: unknown;
  in?: unknown[];
  /** Array-typed answer contains this value (for multiselect answers). */
  includes?: unknown;
  truthy?: boolean;
  all?: SetupCondition[];
  any?: SetupCondition[];
}

export interface SetupValidation {
  required?: boolean;
  /** Regular expression the (stringified) answer must match. */
  pattern?: string;
  /** Message shown when validation fails. */
  message?: string;
  min?: number;
  max?: number;
}

export type SetupQuestionType =
  | 'select'
  | 'multiselect'
  | 'boolean'
  | 'text'
  | 'number'
  | 'json';

export interface SetupQuestion {
  propertyName: string;
  type: SetupQuestionType;
  message: string;
  /** Explanation printed (dimmed) before the prompt. */
  help?: string[];
  default?: unknown;
  /** Value marked with a ★ — the recommended choice. */
  recommended?: unknown;
  /** One sentence explaining the recommendation. */
  recommendedReason?: string;
  choices?: SetupChoice[];
  when?: SetupCondition;
  validate?: SetupValidation;
}

export interface SetupStep {
  id: string;
  title: string;
  intro?: string[];
  when?: SetupCondition;
  questions: SetupQuestion[];
}

/** The "setup" block in module-config.json (version 2). */
export interface SetupSpec {
  version: 2;
  intro?: string[];
  /** Path to an ESM hook file, relative to the module dir. */
  hook?: string;
  steps: SetupStep[];
}

/** Normalized form produced from either a v2 spec or legacy setupQuestions. */
export interface NormalizedSetup {
  intro?: string[];
  hook?: string;
  steps: SetupStep[];
}

/** Result returned by a hook's beforeStep. */
export interface HookBeforeStepResult {
  /** Skip this step entirely (its questions are saved as null). */
  skip?: boolean;
  /** Override question defaults for this step. */
  defaults?: Record<string, unknown>;
  /** Write answers directly (saved, visible to conditions, never prompted). */
  set?: Record<string, unknown>;
  /** Extra lines printed to the user (e.g. results of a live lookup). */
  notes?: string[];
}

export interface HookAfterSetupResult {
  set?: Record<string, unknown>;
}

/** Small console surface handed to hooks so output stays consistent. */
export interface SetupUi {
  info(message: string): void;
  warn(message: string): void;
  success(message: string): void;
  note(title: string, lines: string[]): void;
  table(rows: [string, string][]): void;
}

/** Context passed to every hook function. */
export interface SetupContext {
  moduleName: string;
  moduleDir: string;
  stage: string;
  prefix: string;
  account?: string;
  region?: string;
  awsProfile?: string;
  /**
   * AwsCredentialIdentityProvider for the stage profile (fromIni), or
   * undefined when the stage uses 'inherit'. Typed loosely so the library
   * does not depend on @aws-sdk/credential-providers.
   */
  credentials?: unknown;
  /** Read-only snapshot of answers collected so far. */
  readonly answers: Readonly<Record<string, unknown>>;
  ui: SetupUi;
}

export interface SetupHook {
  beforeStep?(
    stepId: string,
    ctx: SetupContext
  ): Promise<void | HookBeforeStepResult>;
  validate?(
    propertyName: string,
    value: unknown,
    ctx: SetupContext
  ): Promise<true | string>;
  afterSetup?(ctx: SetupContext): Promise<void | HookAfterSetupResult>;
}
