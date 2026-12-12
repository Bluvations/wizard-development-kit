#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { resolveWdkContext } from '../context';
import { FoundationStack } from './foundation-stack';

/**
 * CDK app used by `conjure add-stage` to deploy the per-stage foundation
 * stack. Works with plain `cdk synth/deploy` too:
 *   npx cdk synth --app "node dist/lib/foundation/foundation-app.js" \
 *     -c wdk:prefix=acme -c wdk:stage=dev -c wdk:account=123456789012 -c wdk:region=us-east-1
 */
function main() {
  const app = new cdk.App();
  const ctx = resolveWdkContext(app);
  const createdBy = app.node.tryGetContext('wdk:createdBy') ?? 'conjure';

  new FoundationStack(app, `${ctx.prefix}-${ctx.stage}-foundation`, {
    prefixName: ctx.prefix,
    stageName: ctx.stage,
    moduleName: 'foundation',
    publishOutputs: ctx.publishOutputs,
    env: { account: ctx.account, region: ctx.region },
    description: `WDK Foundation Stack for ${ctx.prefix}-${ctx.stage}`,
    createdBy,
  });

  app.synth();
}

main();
