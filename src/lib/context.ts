import * as fs from 'fs';
import * as path from 'path';
import type { App } from 'aws-cdk-lib';

/** Namespaced CDK context keys understood by WDK. */
export const WDK_CONTEXT = {
  prefix: 'wdk:prefix',
  stage: 'wdk:stage',
  account: 'wdk:account',
  region: 'wdk:region',
  inputs: 'wdk:inputs',
  inputsFile: 'wdk:inputsFile',
  configSource: 'wdk:configSource',
  publishOutputs: 'wdk:publishOutputs',
  s3Defaults: 'wdk:s3Defaults',
} as const;

export interface WdkContext {
  /** Project prefix, e.g. "acme" (required). */
  prefix: string;
  /** Stage name, e.g. "dev" (required). */
  stage: string;
  account?: string;
  region?: string;
  /** Explicit input values: { "stack.property": value }. */
  inputs: Record<string, string>;
  /** Path to a JSON file with input values. */
  inputsFile?: string;
  /** "dynamodb" to read missing inputs from the stage config table. */
  configSource?: string;
  /** "true" to write this module's outputs to the config table. */
  publishOutputs: boolean;
  /** WdkS3 lifecycle default overrides. */
  s3Defaults?: Record<string, unknown>;
  /** Directory containing wdk/, if found while walking up from cwd. */
  projectDir?: string;
}

export interface CoreConfig {
  projectPrefix: string;
  initiatedAt?: string;
  developerName?: string;
  stages?: string[];
}

export interface StageConfig {
  accountNumber: string;
  region: string;
  awsProfile: string;
  addedBy?: string;
  addedAt?: string;
  lastUpdated?: string;
}

export function isValidPrefix(prefix: string): boolean {
  return /^[a-z][a-z-]*[a-z]$/.test(prefix) && prefix.length <= 15;
}

/** Walk up from `from` until a directory containing wdk/core.json is found. */
export function findWdkProjectDir(from: string = process.cwd()): string | undefined {
  let dir = path.resolve(from);
  while (true) {
    if (fs.existsSync(path.join(dir, 'wdk', 'core.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export function readJsonFile<T>(file: string): T | undefined {
  try {
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
    }
  } catch {
    // fall through — treated as missing
  }
  return undefined;
}

/**
 * Resolve the WDK context for a CDK app.
 *
 * Precedence: CDK context `wdk:*` > env vars (WDK_PREFIX, WDK_STAGE,
 * CDK_DEFAULT_ACCOUNT, CDK_DEFAULT_REGION) > WDK project files
 * (wdk/core.json + wdk/<stage>.json), found by walking up from cwd.
 */
export function resolveWdkContext(app: App): WdkContext {
  const ctx = (key: string) => app.node.tryGetContext(key);

  const projectDir = findWdkProjectDir();
  const core = projectDir
    ? readJsonFile<CoreConfig>(path.join(projectDir, 'wdk', 'core.json'))
    : undefined;

  const prefix = (
    ctx(WDK_CONTEXT.prefix) ??
    process.env.WDK_PREFIX ??
    core?.projectPrefix ??
    ''
  ).trim().toLowerCase();

  const stage = (
    ctx(WDK_CONTEXT.stage) ??
    process.env.WDK_STAGE ??
    ''
  ).trim().toLowerCase();

  // Stage file gives account/region for the resolved stage.
  const stageFile = projectDir && stage
    ? readJsonFile<StageConfig>(path.join(projectDir, 'wdk', `${stage}.json`))
    : undefined;

  const account = ctx(WDK_CONTEXT.account) ?? process.env.CDK_DEFAULT_ACCOUNT ?? stageFile?.accountNumber;
  const region = ctx(WDK_CONTEXT.region) ?? process.env.CDK_DEFAULT_REGION ?? stageFile?.region;

  if (!prefix) {
    throw new Error(
      'WDK project prefix is required. Provide it either:\n' +
        '  - as CDK context:  -c wdk:prefix=<prefix>  (or "wdk:prefix" in cdk.json context), or\n' +
        '  - via the conjure CLI: run "conjure init" then deploy/synth through "conjure <command>" ' +
        '(reads wdk/core.json).'
    );
  }
  if (!isValidPrefix(prefix)) {
    throw new Error(
      `Invalid WDK prefix "${prefix}". Use up to 15 lowercase letters and hyphens, ` +
        'not starting or ending with a hyphen.'
    );
  }
  if (!stage) {
    throw new Error(
      'WDK stage is required. Provide it either:\n' +
        '  - as CDK context:  -c wdk:stage=<stage>  (or "wdk:stage" in cdk.json context), or\n' +
        '  - via the conjure CLI: "conjure deploy <stage> <module>" / "conjure synth <stage> <module>".'
    );
  }

  const inputs = parseObjectContext<Record<string, string>>(WDK_CONTEXT.inputs, ctx(WDK_CONTEXT.inputs)) ?? {};

  const rawFile = ctx(WDK_CONTEXT.inputsFile);
  const inputsFile = rawFile
    ? path.resolve(String(rawFile))
    : (() => {
        const candidate = path.resolve(process.cwd(), `wdk.inputs.${stage}.json`);
        return fs.existsSync(candidate) ? candidate : undefined;
      })();

  const publishRaw = ctx(WDK_CONTEXT.publishOutputs) ?? process.env.WDK_PUBLISH_OUTPUTS;

  return {
    prefix,
    stage,
    account,
    region,
    inputs,
    inputsFile,
    configSource: ctx(WDK_CONTEXT.configSource) ?? process.env.WDK_CONFIG_SOURCE,
    publishOutputs: String(publishRaw) === 'true',
    s3Defaults: parseObjectContext<Record<string, unknown>>(WDK_CONTEXT.s3Defaults, ctx(WDK_CONTEXT.s3Defaults)),
    projectDir,
  };
}

/**
 * Object-valued context arrives as an object from cdk.json but as a JSON
 * string from the command line (`-c wdk:inputs='{"a.b":"x"}'`); accept both.
 */
function parseObjectContext<T extends object>(key: string, raw: unknown): T | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'object') return { ...(raw as T) };
  if (typeof raw === 'string') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`Invalid JSON for -c ${key}: ${raw}`);
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as T;
  }
  throw new Error(`-c ${key} must be a JSON object, e.g. -c ${key}='{"key":"value"}'`);
}
