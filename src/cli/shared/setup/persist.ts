import {
  DynamoDBClient,
  PutItemCommand,
  QueryCommand,
} from '@aws-sdk/client-dynamodb';
import { fromIni } from '@aws-sdk/credential-providers';

/** Anything with a send() that accepts DynamoDB commands — injectable for tests. */
export interface ConfigTableClient {
  send(command: PutItemCommand | QueryCommand): Promise<unknown>;
}

/** Strings stay as-is; everything else is JSON.stringify'd (null → "null"). */
export function serializeSetupValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'null';
  return JSON.stringify(value);
}

/** Parse a stored string back to its typed value (JSON when possible). */
export function parseSetupValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function inferType(value: unknown): string {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (value === null || Array.isArray(value) || typeof value === 'object') return 'json';
  return 'string';
}

/** Write setup answers under stackName "<module>.setup". */
export async function writeSetupAnswers(
  client: ConfigTableClient,
  tableName: string,
  moduleName: string,
  answers: Record<string, unknown>
): Promise<number> {
  let written = 0;
  for (const [propertyName, value] of Object.entries(answers)) {
    await client.send(
      new PutItemCommand({
        TableName: tableName,
        Item: {
          stackName: { S: `${moduleName}.setup` },
          propertyName: { S: propertyName },
          value: { S: serializeSetupValue(value) },
          type: { S: inferType(value) },
        },
      })
    );
    written++;
  }
  return written;
}

/** Read previously-saved answers for a module (used by `configure`). */
export async function loadSetupAnswers(
  client: ConfigTableClient,
  tableName: string,
  moduleName: string
): Promise<Record<string, unknown>> {
  const res = (await client.send(
    new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'stackName = :s',
      ExpressionAttributeValues: { ':s': { S: `${moduleName}.setup` } },
    })
  )) as { Items?: Record<string, { S?: string }>[] };
  const out: Record<string, unknown> = {};
  for (const item of res.Items ?? []) {
    const key = item.propertyName?.S;
    const raw = item.value?.S;
    if (key !== undefined && raw !== undefined) out[key] = parseSetupValue(raw);
  }
  return out;
}

/**
 * Ensure requiredInputs lists `<module>.setup.<prop>` for every provided
 * property (declared questions plus hook `set` keys).
 */
export function mergeSetupRequiredInputs(
  requiredInputs: string[] | undefined,
  moduleName: string,
  propertyNames: string[]
): string[] {
  const out = [...(requiredInputs ?? [])];
  const prefix = `${moduleName}.setup.`;
  const has = (full: string) =>
    out.includes(full) || out.includes(full.slice(prefix.length));
  for (const p of propertyNames) {
    const full = `${prefix}${p}`;
    if (!has(full)) out.push(full);
  }
  return out;
}

export function createConfigTableClient(region?: string, profile?: string): DynamoDBClient {
  if (profile && profile !== 'inherit') {
    return new DynamoDBClient({ region, credentials: fromIni({ profile }) });
  }
  return new DynamoDBClient({ region });
}

export function stageCredentialsProvider(profile?: string): unknown {
  if (profile && profile !== 'inherit') {
    return fromIni({ profile });
  }
  return undefined;
}
