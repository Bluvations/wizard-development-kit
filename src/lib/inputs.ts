import type { App } from 'aws-cdk-lib';
import { loadConfigFromDynamoDB, getConfigTableName, LoadedConfig } from './config-table';
import { readJsonFile, WdkContext } from './context';
import * as path from 'path';

/**
 * Resolve required input values for a module before constructing stacks.
 *
 * Precedence per key: `wdk:inputs` context > inputs file > config table
 * (only when `wdk:configSource=dynamodb`). A required input that is still
 * missing produces one error listing every missing key and the three ways
 * to provide it.
 */
export async function resolveInputs(
  app: App,
  requiredInputs: string[],
  ctx: WdkContext
): Promise<LoadedConfig> {
  const required = Array.from(
    new Set((requiredInputs || []).map((i) => i.trim()).filter(Boolean))
  );
  const resolved: LoadedConfig = {};
  // Store non-strings as JSON (like the config table) so arrays/booleans/numbers round-trip.
  const asInput = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));

  // 1. explicit wdk:inputs context
  for (const key of required) {
    if (ctx.inputs[key] !== undefined) {
      resolved[key] = asInput(ctx.inputs[key]);
    }
  }

  // 2. inputs file (explicit wdk:inputsFile, or default wdk.inputs.<stage>.json)
  const missingAfterContext = required.filter((k) => !(k in resolved));
  if (missingAfterContext.length > 0 && ctx.inputsFile) {
    const fileValues = readJsonFile<Record<string, unknown>>(path.resolve(ctx.inputsFile)) ?? {};
    for (const key of missingAfterContext) {
      if (fileValues[key] !== undefined) {
        resolved[key] = asInput(fileValues[key]);
      }
    }
  }

  // 3. DynamoDB config table (only when enabled)
  const missingAfterFile = required.filter((k) => !(k in resolved));
  if (missingAfterFile.length > 0 && ctx.configSource === 'dynamodb') {
    const tableName = getConfigTableName(ctx.prefix, ctx.stage);
    const fromTable = await loadConfigFromDynamoDB(tableName, missingAfterFile, ctx.region ?? '');
    Object.assign(resolved, fromTable);
  }

  const missing = required.filter((k) => !(k in resolved));
  if (missing.length > 0) {
    throw new Error(
      `Missing required WDK input${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}\n` +
        'Provide each value in one of three ways:\n' +
        `  1. CDK context:  -c wdk:inputs='{"${missing[0]}":"<value>"}'  (or "wdk:inputs" in cdk.json context)\n` +
        `  2. An inputs file: -c wdk:inputsFile=<path>, or wdk.inputs.${ctx.stage}.json in the module directory\n` +
        '  3. The stage DynamoDB config table: deploy the module via the conjure CLI ' +
        '("conjure deploy <stage> <module>"), which sets -c wdk:configSource=dynamodb ' +
        'and reads values written by the providing stacks.'
    );
  }

  return resolved;
}
