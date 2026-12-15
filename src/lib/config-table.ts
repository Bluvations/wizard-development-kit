import { DynamoDBClient, BatchGetItemCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import * as cdk from 'aws-cdk-lib';
import * as cr from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';

export interface ConfigValue {
  stackName: string;
  propertyName: string;
  value: string;
  type: string;
}

/** Format: "stackName.propertyName" -> value. */
export type LoadedConfig = Record<string, string>;

/** Table created by the per-stage foundation stack for shared config values. */
export function getConfigTableName(prefixName: string, stageName: string): string {
  return `${prefixName}-${stageName}-config`;
}

/**
 * Loads configuration values from DynamoDB at synthesis time.
 * Only used when `wdk:configSource=dynamodb`.
 */
export async function loadConfigFromDynamoDB(
  tableName: string,
  requiredInputs: string[],
  region: string
): Promise<LoadedConfig> {
  const uniqueRequiredInputs = Array.from(
    new Set((requiredInputs || []).map((i) => i.trim()).filter((i) => i.length > 0))
  );
  if (uniqueRequiredInputs.length === 0) {
    return {};
  }

  const client = new DynamoDBClient({ region });
  const config: LoadedConfig = {};

  const keys = uniqueRequiredInputs.map((input) => {
    const lastDotIndex = input.lastIndexOf('.');
    if (lastDotIndex <= 0 || lastDotIndex === input.length - 1) {
      throw new Error(`Invalid required input format: ${input}. Expected: <stackName>.<propertyName>`);
    }
    return {
      stackName: { S: input.slice(0, lastDotIndex) },
      propertyName: { S: input.slice(lastDotIndex + 1) },
    };
  });

  const response = await client.send(
    new BatchGetItemCommand({
      RequestItems: { [tableName]: { Keys: keys } },
    })
  );

  if (response.Responses?.[tableName]) {
    for (const item of response.Responses[tableName]) {
      const unmarshalled = unmarshall(item) as ConfigValue;
      config[`${unmarshalled.stackName}.${unmarshalled.propertyName}`] = unmarshalled.value;
    }
  }

  return config;
}

export interface ConfigWriterProps {
  tableName: string;
  stackName: string;
  properties: Array<{
    propertyName: string;
    value: string;
    type: string;
  }>;
}

/**
 * Writes configuration values to the DynamoDB config table at deploy time,
 * via a CloudFormation custom resource (ported from the legacy ConfigWriter).
 */
export class ConfigWriter extends Construct {
  constructor(scope: Construct, id: string, props: ConfigWriterProps) {
    super(scope, id);

    const writeRequests = props.properties.map((prop) => ({
      PutRequest: {
        Item: {
          stackName: { S: props.stackName },
          propertyName: { S: prop.propertyName },
          value: { S: typeof prop.value === 'string' ? prop.value : JSON.stringify(prop.value) },
          type: { S: prop.type },
        },
      },
    }));

    const batchSize = 25;
    const batches: (typeof writeRequests)[] = [];
    for (let i = 0; i < writeRequests.length; i += batchSize) {
      batches.push(writeRequests.slice(i, i + batchSize));
    }

    const tableArn = `arn:aws:dynamodb:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:table/${props.tableName}`;

    batches.forEach((batch, batchIndex) => {
      const resourceId = batches.length > 1 ? `Writer-Batch${batchIndex}` : 'Writer';
      const call = {
        service: 'DynamoDB',
        action: 'batchWriteItem',
        parameters: {
          RequestItems: { [props.tableName]: batch },
        },
        physicalResourceId: cr.PhysicalResourceId.of(
          `${props.stackName}-config-writer-${batchIndex}-${Date.now()}`
        ),
      };
      new cr.AwsCustomResource(this, resourceId, {
        onCreate: call,
        onUpdate: call,
        // BatchWriteItem is in Lambda's bundled SDK; skip downloading the latest SDK on every run.
        installLatestAwsSdk: false,
        policy: cr.AwsCustomResourcePolicy.fromSdkCalls({ resources: [tableArn] }),
      });
    });
  }
}
