# Wizard Development Kit (WDK)

The easy way to deploy Conjure CX module repositories interdependently across
stages (dev/test/prod). One npm package provides both the CDK library and the
`conjure` CLI — and every WDK module also works with plain `cdk` commands and
your own configuration, no CLI or DynamoDB config table required.

## Install

Install it in your project (requires Node.js 20+):

```bash
npm install -D @bluvations/wizard-development-kit
```

## Quick start (5 commands)

```bash
npx conjure init                    # create a WDK project (wdk/core.json)
npx conjure add-stage               # pick stage + AWS profile; bootstraps CDK and deploys the foundation stack
npx conjure create-module           # scaffold a module directory
npx conjure deploy dev my-module    # deploy one module
npx conjure deploy-all dev          # deploy every module in dependency order
```

Other commands: `npx conjure synth <stage> <module>`, `npx conjure synth-all <stage>`,
`npx conjure add-module <name>` (installs a `bluvations/conjure-<name>` module and runs its
guided setup; `--stage`, `--answers <file>`, `--yes`),
`npx conjure configure <module-dir>` (re-run a module's guided setup),
`npx conjure doctor`, `npx conjure destroy <stage> [module] [--dry-run]`.

## Guided setup for module authors

A module can define a guided setup in `module-config.json` under `"setup"`
(version 2). Setup runs on `conjure add-module` and `conjure configure`:
steps have intros, questions have help text, recommendations (★) and `when`
conditions, and an optional ESM hook (`"hook": "setup/hook.mjs"`) can skip
steps, seed defaults, set answers silently, and run live async validation
(e.g. checking an AWS resource exists). Answers are saved to the stage
config table as `<module>.setup.<property>` and read back inside the stack
via `getSetup<T>(name, fallback)` on `WdkModule`. Full schema and hook API:
https://www.conjure.cx/repos/wizard-development-kit

## Using modules with plain CDK

WDK modules need no WDK files and make no AWS calls at synth unless you opt in.
All configuration travels through namespaced CDK context keys:

```bash
npx cdk synth \
  -c wdk:prefix=acme \
  -c wdk:stage=dev \
  -c wdk:account=123456789012 \
  -c wdk:region=us-east-1 \
  -c wdk:inputs='{"foundation.EncryptionKeyArn":"arn:aws:kms:..."}'
```

| Context key | Meaning |
|---|---|
| `wdk:prefix` / `wdk:stage` | Project prefix and stage (required) |
| `wdk:account` / `wdk:region` | Deployment environment (optional) |
| `wdk:inputs` | `{ "<stack>.<property>": value }` for required inputs |
| `wdk:inputsFile` | JSON file with inputs (default: `wdk.inputs.<stage>.json`) |
| `wdk:configSource` | `"dynamodb"` reads missing inputs from the stage config table (CLI sets this) |
| `wdk:publishOutputs` | `"true"` writes outputs to the config table (CLI sets this) |
| `wdk:s3Defaults` | S3 lifecycle default overrides for `WdkS3` |

Full guides, diagrams and architecture: https://www.conjure.cx/repos/wizard-development-kit
