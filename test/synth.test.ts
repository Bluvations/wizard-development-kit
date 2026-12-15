import { describe, it, expect } from 'vitest';
import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Construct } from 'constructs';
import { WdkModule, WdkModuleProps } from '../src/lib/wdk-module';
import { resolveWdkContext, resolveInputs } from '../src/lib';
import { FoundationStack } from '../src/lib/foundation/foundation-stack';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';

class SampleModule extends WdkModule {
  protected initialize(): void {
    const key = this.getFoundationEncryptionKey();
    const val = this.getInput('foundation', 'EncryptionKeyArn');
    this.createOutput('Echo', val, 'string', true);
    this.createOutput('KeyArn', key.keyArn, 'arn', true);
  }
}

function makeApp(context: Record<string, unknown>) {
  return new cdk.App({ context });
}

describe('WdkModule synth (plain CDK, no wdk files)', () => {
  it('synthesizes with context only — name, tags, outputs, no config writer', async () => {
    const app = makeApp({
      'wdk:prefix': 'acme',
      'wdk:stage': 'dev',
      'wdk:account': '123456789012',
      'wdk:region': 'us-east-1',
      'wdk:inputs': { 'foundation.EncryptionKeyArn': 'arn:aws:kms:us-east-1:123456789012:key/abc' },
    });
    const ctx = resolveWdkContext(app);
    const loaded = await resolveInputs(app, ['foundation.EncryptionKeyArn'], ctx);
    const stack = new SampleModule(app, 'acme-dev-sample', {
      prefixName: ctx.prefix,
      stageName: ctx.stage,
      moduleName: 'sample',
      loadedConfig: loaded,
      publishOutputs: ctx.publishOutputs,
    });
    const t = Template.fromStack(stack);

    expect(stack.stackName).toBe('acme-dev-sample');

    // Export names are deterministic
    const outputs = t.findOutputs('*');
    const exportNames = Object.values(outputs).map(
      (o: any) => o.Export?.Name
    );
    expect(exportNames).toContain('acme-dev-sample-Echo');
    expect(exportNames).toContain('acme-dev-sample-KeyArn');

    // Tags applied
    expect(stack.tags.tagValues()).toMatchObject({
      Project: 'acme',
      Stage: 'dev',
      Module: 'sample',
      ManagedBy: 'WDK',
    });

    // No custom-resource writer when publishOutputs is off
    const resources = (t.toJSON().Resources ?? {}) as Record<string, { Type: string }>;
    const custom = Object.values(resources).filter((r) => r.Type.startsWith('Custom::'));
    expect(custom.length).toBe(0);
  });

  it('adds the config-table writer when wdk:publishOutputs=true', async () => {
    const app = makeApp({
      'wdk:prefix': 'acme',
      'wdk:stage': 'dev',
      'wdk:account': '123456789012',
      'wdk:region': 'us-east-1',
      'wdk:publishOutputs': 'true',
      'wdk:inputs': { 'foundation.EncryptionKeyArn': 'arn:aws:kms:us-east-1:123456789012:key/abc' },
    });
    const ctx = resolveWdkContext(app);
    const loaded = await resolveInputs(app, ['foundation.EncryptionKeyArn'], ctx);
    const stack = new SampleModule(app, 'acme-dev-sample', {
      prefixName: ctx.prefix,
      stageName: ctx.stage,
      moduleName: 'sample',
      loadedConfig: loaded,
      publishOutputs: ctx.publishOutputs,
    });
    const resources = Template.fromStack(stack).toJSON().Resources as Record<
      string,
      { Type: string }
    >;
    const custom = Object.values(resources).filter((r) => r.Type.startsWith('Custom::'));
    expect(custom.length).toBeGreaterThan(0);
  });
});

describe('WdkModule outputs', () => {
  it('does not export empty values (CloudFormation rejects them) but still publishes them', () => {
    class EmptyOut extends WdkModule {
      protected initialize(): void {
        this.createOutput('Off', '', 'string', true);
        this.createOutput('On', 'x', 'string', true);
      }
    }
    const app = makeApp({});
    const stack = new EmptyOut(app, 'acme-dev-e', {
      prefixName: 'acme', stageName: 'dev', moduleName: 'e', publishOutputs: true,
      env: { account: '123456789012', region: 'us-east-1' },
    });
    const t = Template.fromStack(stack).toJSON();
    const outs = Object.values(t.Outputs) as any[];
    expect(outs.find((o) => o.Export?.Name === 'acme-dev-e-On')).toBeTruthy();
    expect(outs.some((o) => o.Export?.Name === 'acme-dev-e-Off')).toBe(false);
    const writer = Object.values(t.Resources as Record<string, any>).find((r) => r.Type === 'Custom::AWS');
    expect(JSON.parse(writer.Properties.Create).parameters.RequestItems['acme-dev-config'].map(
      (w: any) => w.PutRequest.Item.propertyName.S)).toEqual(['Off', 'On']);
  });
});

describe('FoundationStack synth', () => {
  it('creates KMS key (rotation on), access-logs bucket, config table', () => {
    const app = makeApp({
      'wdk:prefix': 'acme',
      'wdk:stage': 'dev',
      'wdk:account': '123456789012',
      'wdk:region': 'us-east-1',
    });
    const ctx = resolveWdkContext(app);
    const stack = new FoundationStack(app, 'acme-dev-foundation', {
      prefixName: ctx.prefix,
      stageName: ctx.stage,
      moduleName: 'foundation',
      env: { account: ctx.account, region: ctx.region },
    });
    const t = Template.fromStack(stack);

    t.hasResourceProperties('AWS::KMS::Key', { EnableKeyRotation: true });
    t.hasResourceProperties('AWS::S3::Bucket', { BucketName: 'acme-dev-access-logs' });
    const policies = Object.values(t.findResources('AWS::S3::BucketPolicy')) as any[];
    const statements = policies.flatMap((p) => p.Properties.PolicyDocument.Statement);
    expect(statements.some((s: any) => s.Sid === 'S3ServerAccessLogsPolicy' && s.Principal?.Service === 'logging.s3.amazonaws.com')).toBe(true);
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'acme-dev-config',
      KeySchema: [
        { AttributeName: 'stackName', KeyType: 'HASH' },
        { AttributeName: 'propertyName', KeyType: 'RANGE' },
      ],
    });

    const outputs = t.findOutputs('*');
    const exportNames = Object.values(outputs).map((o: any) => o.Export?.Name);
    expect(exportNames).toContain('acme-dev-foundation-EncryptionKeyArn');
    expect(exportNames).toContain('acme-dev-foundation-AccessLogsBucketName');
  });

  it('writes its outputs only after the config table exists', () => {
    const app = makeApp({});
    const stack = new FoundationStack(app, 'acme-dev-foundation', {
      prefixName: 'acme',
      stageName: 'dev',
      moduleName: 'foundation',
      publishOutputs: true,
      env: { account: '123456789012', region: 'us-east-1' },
    });
    const resources = Template.fromStack(stack).toJSON().Resources as Record<
      string,
      { Type: string; DependsOn?: string[] }
    >;
    const tableId = Object.keys(resources).find((id) => resources[id].Type === 'AWS::DynamoDB::Table')!;
    const writers = Object.values(resources).filter((r) => r.Type === 'Custom::AWS');
    expect(writers.length).toBeGreaterThan(0);
    for (const w of writers) expect(w.DependsOn ?? []).toContain(tableId);
  });
});
