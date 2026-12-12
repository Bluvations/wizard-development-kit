# {{MODULE_NAME_PASCAL}} Module

{{MODULE_DESCRIPTION}}

A WDK (Wizard Development Kit) module. It works two ways:

## With the conjure CLI

From the WDK project root:

```bash
conjure deploy <stage> {{MODULE_NAME_KEBAB}}
```

The CLI resolves `wdk/core.json` + `wdk/<stage>.json`, reads shared values from the
stage DynamoDB config table, and publishes this module's outputs back to it.

## With plain CDK

No WDK files needed — supply everything as CDK context:

```bash
npx cdk synth \
  -c wdk:prefix=<prefix> \
  -c wdk:stage=<stage> \
  -c wdk:account=<account> \
  -c wdk:region=<region>
```

### Required inputs

{{REQUIRED_INPUTS_LIST}}

Provide each via `-c wdk:inputs='{"<stack>.<property>":"<value>"}'`, a
`wdk.inputs.<stage>.json` file in this directory, or `-c wdk:inputsFile=<path>`.
Only with `wdk:configSource=dynamodb` (set automatically by the CLI) are missing
inputs read from the stage config table.

### Outputs

Emitted as CloudFormation exports named
`<prefix>-<stage>-{{MODULE_NAME_KEBAB}}-<Property>`. They are written to the
stage config table only when `wdk:publishOutputs=true` (the CLI does this).
