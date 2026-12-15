import * as fs from 'fs';
import * as path from 'path';
import pc from 'picocolors';
import { getConfigTableName } from '../../../lib/config-table';
import { SetupContext, SetupSpec } from '../../../lib/setup-types';
import { ModuleConfig } from '../project';
import { createSetupUi } from './format';
import { loadSetupHook } from './hook';
import { Prompter, PromptsPrompter } from './prompter';
import { runSetup } from './runner';
import {
  ConfigTableClient,
  mergeSetupRequiredInputs,
  writeSetupAnswers,
} from './persist';
import { normalizeSetup, validateSetupSchema } from './schema';

export interface ModuleSetupOptions {
  moduleDir: string;
  moduleConfig: ModuleConfig;
  stage: string;
  prefix: string;
  account?: string;
  region?: string;
  awsProfile?: string;
  /** AwsCredentialIdentityProvider for the stage profile (or undefined). */
  credentials?: unknown;
  /** Pre-filled answers (--answers file / previously saved values in add-module). */
  presets?: Record<string, unknown>;
  /** Prompt defaults only (existing answers in `configure`). */
  initialDefaults?: Record<string, unknown>;
  /** Accept defaults for missing values and skip the review screen. */
  yes?: boolean;
  prompter?: Prompter;
  /** Config-table client; when omitted nothing is persisted (dry runs/tests). */
  client?: ConfigTableClient;
}

export type ModuleSetupOutcome = 'saved' | 'cancelled' | 'no-setup';

/**
 * Run guided setup for one module dir: normalize + validate the schema,
 * load the optional hook, run the interactive engine, then persist answers
 * to the stage config table and merge `<module>.setup.*` requiredInputs
 * back into module-config.json.
 */
export async function runModuleSetup(opts: ModuleSetupOptions): Promise<ModuleSetupOutcome> {
  const { moduleDir } = opts;
  const ui = createSetupUi();
  const setup = normalizeSetup(opts.moduleConfig);
  if (setup.steps.length === 0) return 'no-setup';

  const schemaErrors = validateSetupSchema(setup);
  if (schemaErrors.length > 0) {
    console.log(pc.red('\n❌ This module\'s setup schema has problems:'));
    for (const e of schemaErrors) console.log(pc.red(`   - ${e}`));
    console.log(pc.dim('   Ask the module author to fix module-config.json.'));
    return 'cancelled';
  }

  let hook: import('../../../lib/setup-types').SetupHook | undefined;
  try {
    hook = await loadSetupHook(moduleDir, setup.hook);
  } catch (e) {
    ui.warn(`Could not load setup hook: ${(e as Error).message}`);
    hook = undefined;
  }

  const result = await runSetup({
    setup,
    hook,
    prompter: opts.prompter ?? new PromptsPrompter(),
    presets: opts.presets,
    initialDefaults: opts.initialDefaults,
    yes: opts.yes,
    ctx: {
      moduleName: opts.moduleConfig.moduleName,
      moduleDir,
      stage: opts.stage,
      prefix: opts.prefix,
      account: opts.account,
      region: opts.region,
      awsProfile: opts.awsProfile,
      credentials: opts.credentials,
      ui,
    } as Omit<SetupContext, 'answers'>,
  });
  if (!result) {
    console.log(pc.yellow('\nSetup cancelled — nothing was saved.'));
    return 'cancelled';
  }

  // Every required `<module>.setup.*` key must exist at synth time, including keys only a hook sets
  // in some modes (e.g. existing-instance details in create mode): save those as null.
  const setupPrefix = `${opts.moduleConfig.moduleName}.setup.`;
  for (const key of opts.moduleConfig.requiredInputs ?? []) {
    if (key.startsWith(setupPrefix)) {
      const prop = key.slice(setupPrefix.length);
      if (!Object.prototype.hasOwnProperty.call(result.answers, prop)) result.answers[prop] = null;
    }
  }

  if (opts.client) {
    const tableName = getConfigTableName(opts.prefix, opts.stage);
    const n = await writeSetupAnswers(
      opts.client,
      tableName,
      opts.moduleConfig.moduleName,
      result.answers
    );
    ui.success(`${n} setup answer${n === 1 ? '' : 's'} saved to ${tableName}`);
  } else {
    ui.warn('No stage config-table client — answers were NOT saved to DynamoDB.');
  }

  // Merge <module>.setup.* entries into requiredInputs and write back.
  const configPath = path.join(moduleDir, 'module-config.json');
  const declared = setup.steps.flatMap((s) => s.questions.map((q) => q.propertyName));
  const propNames = [...new Set([...declared, ...result.setKeys])];
  const merged = mergeSetupRequiredInputs(
    opts.moduleConfig.requiredInputs,
    opts.moduleConfig.moduleName,
    propNames
  );
  const onDisk = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as ModuleConfig;
  const current = new Set(onDisk.requiredInputs ?? []);
  // Only rewrite when something is missing, so a module that already declares its setup inputs stays
  // unmodified in its git clone (and `git pull` keeps working).
  if (merged.some((k) => !current.has(k))) {
    onDisk.requiredInputs = merged;
    fs.writeFileSync(configPath, JSON.stringify(onDisk, null, 2));
  }

  return 'saved';
}

/** Read the answers file passed via --answers (JSON object). */
export function readAnswersFile(file: string): Record<string, unknown> {
  const p = path.resolve(file);
  if (!fs.existsSync(p)) {
    throw new Error(`Answers file not found: ${file}`);
  }
  const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Answers file must contain a JSON object: ${file}`);
  }
  return parsed as Record<string, unknown>;
}

export type { SetupSpec };
