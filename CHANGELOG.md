# Changelog

## 0.2.8

- `add-module`/`configure` no longer rewrite `module-config.json` when it already declares every
  setup input, so module clones stay clean for `git pull`.
- `add-stage` preselects the current environment's region for the `inherit` profile.
- `destroy`: the foundation prompt now says its KMS key, config table and access-logs bucket are
  retained (they were never deleted).

## 0.2.7

- Fix: `createOutput` with an empty value (e.g. a disabled feature) no longer creates an export —
  CloudFormation rejects empty exports. The value is still published to the config table as "".

## 0.2.6

- Fix: required `<module>.setup.*` keys that only a hook sets (in some modes) are saved as `null`
  when unset, so synth doesn't fail with missing inputs.

## 0.2.5

- Fix: setup hooks (`setup/hook.mjs`) now load from the published CLI (the compiled build
  turned `import()` into `require()`, which can't load ESM).
- `add-stage` asks for the region once, preselecting the profile's default region.
- Foundation: use `pointInTimeRecoverySpecification`; the config writer no longer downloads
  the latest AWS SDK on every deploy (`installLatestAwsSdk: false`).
- `init` no longer triggers Node's DEP0190 warning when installing dependencies.

## 0.2.4

- Fix: the foundation access-logs bucket now allows S3 server access log delivery
  (`logging.s3.amazonaws.com`, same account), so WdkS3 access logs actually arrive.

## 0.2.3

- Fix: non-string values in `-c wdk:inputs` / inputs files (arrays, booleans, numbers) are stored as
  JSON so `getSetup` reads them back typed (previously arrays became `"a,b"`).
- Fix: the setup schema validator accepts an array of recommended values on `multiselect` questions.

## 0.2.2

- `add-module` clones only `bluvations/conjure-<name>` (the `wdk-<name>` fallback is removed).

## 0.2.1

- Module repos are now named `bluvations/conjure-<name>`. `add-module <name>` clones
  `conjure-<name>` and falls back to the legacy `wdk-<name>` repo if it doesn't exist.

## 0.2.0

- Guided setup for modules: `module-config.json` gains a `setup` v2 block with
  multi-step flows, per-question help, recommendations, and `when` conditions.
  Legacy flat `setupQuestions` still work (normalized to one step).
- Optional ESM setup hooks (`setup/hook.mjs`): `beforeStep` (skip steps, seed
  defaults, set answers, show notes), async `validate` (e.g. live AWS lookups),
  and `afterSetup`. `add-module` now runs `npm install` in the cloned module
  before setup so hooks can use the module's own dependencies.
- `add-module` accepts `--stage`, `--answers <file.json>` and `--yes`.
- New `conjure configure <module-dir>` re-runs setup using the saved answers
  as defaults.
- `WdkModule.getSetup<T>(name, fallback)` reads typed setup answers from the
  loaded config.
- Fix: the foundation stack writes its outputs only after its config table exists
  (previously the first `add-stage` could race).

## 0.1.0

- Initial public release: `conjure` CLI (init, add-stage, create-module,
  add-module, synth, deploy, synth-all, deploy-all, doctor, destroy), the
  `WdkModule` base stack, DynamoDB config-table loader/writer, `WdkS3` and
  `WdkKinesisStream` constructs, and the per-stage `FoundationStack`.
- Every module is also deployable with plain `cdk` commands via `wdk:*`
  context keys — no CLI or config table required.
