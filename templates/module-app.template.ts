#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { resolveWdkContext, resolveInputs } from '@bluvations/wizard-development-kit';
import { {{MODULE_NAME_PASCAL}}Stack } from './{{MODULE_NAME_KEBAB}}-stack';
import * as moduleConfig from './module-config.json';

async function main() {
  const app = new cdk.App();
  const ctx = resolveWdkContext(app);

  // Resolve required inputs declared in module-config.json.
  const loadedConfig = await resolveInputs(app, moduleConfig.requiredInputs ?? [], ctx);

  new {{MODULE_NAME_PASCAL}}Stack(app, `${ctx.prefix}-${ctx.stage}-{{MODULE_NAME_KEBAB}}`, {
    prefixName: ctx.prefix,
    stageName: ctx.stage,
    moduleName: '{{MODULE_NAME_KEBAB}}',
    loadedConfig,
    publishOutputs: ctx.publishOutputs,
    env: ctx.account || ctx.region ? { account: ctx.account, region: ctx.region } : undefined,
    description: `WDK {{MODULE_NAME_PASCAL}} Module for ${ctx.prefix}-${ctx.stage}`,
  });

  app.synth();
}

main().catch((error) => {
  console.error('Error:', error.message);
  process.exit(1);
});
