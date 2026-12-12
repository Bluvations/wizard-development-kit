import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as cdk from 'aws-cdk-lib';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveWdkContext, isValidPrefix, findWdkProjectDir } from '../src/lib/context';

const ENV_KEYS = ['WDK_PREFIX', 'WDK_STAGE', 'CDK_DEFAULT_ACCOUNT', 'CDK_DEFAULT_REGION'];

describe('resolveWdkContext', () => {
  let saved: Record<string, string | undefined> = {};
  let tmp: string;
  let origCwd: string;

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wdk-ctx-')));
    origCwd = process.cwd();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    process.chdir(origCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function makeProject(prefix = 'acme', stage = 'dev') {
    const wdk = path.join(tmp, 'wdk');
    fs.mkdirSync(wdk, { recursive: true });
    fs.writeFileSync(path.join(wdk, 'core.json'), JSON.stringify({ projectPrefix: prefix, stages: [stage] }));
    fs.writeFileSync(
      path.join(wdk, `${stage}.json`),
      JSON.stringify({ accountNumber: '111122223333', region: 'us-west-2', awsProfile: 'inherit' })
    );
    return wdk;
  }

  it('takes values from CDK context over env and files', () => {
    makeProject();
    process.env.WDK_PREFIX = 'envpre';
    process.env.WDK_STAGE = 'prod';
    const app = new cdk.App({
      context: { 'wdk:prefix': 'ctxpre', 'wdk:stage': 'dev', 'wdk:account': '999988887777', 'wdk:region': 'eu-west-1' },
    });
    process.chdir(tmp);
    const ctx = resolveWdkContext(app);
    expect(ctx.prefix).toBe('ctxpre');
    expect(ctx.stage).toBe('dev');
    expect(ctx.account).toBe('999988887777');
    expect(ctx.region).toBe('eu-west-1');
  });

  it('falls back to env vars, then project files', () => {
    process.env.WDK_PREFIX = 'envpre';
    process.env.WDK_STAGE = 'stg';
    process.env.CDK_DEFAULT_ACCOUNT = '444455556666';
    const app = new cdk.App();
    process.chdir(tmp);
    let ctx = resolveWdkContext(app);
    expect(ctx.prefix).toBe('envpre');
    expect(ctx.stage).toBe('stg');
    expect(ctx.account).toBe('444455556666');

    // Files only
    delete process.env.WDK_PREFIX;
    delete process.env.WDK_STAGE;
    delete process.env.CDK_DEFAULT_ACCOUNT;
    makeProject('filepre', 'dev');
    // Stage is never guessed from files; it must be given explicitly.
    ctx = resolveWdkContext(new cdk.App({ context: { 'wdk:stage': 'dev' } }));
    expect(ctx.prefix).toBe('filepre');
    expect(ctx.stage).toBe('dev');
    expect(ctx.account).toBe('111122223333');
    expect(ctx.region).toBe('us-west-2');
  });

  it('finds project files walking up from a nested dir', () => {
    makeProject();
    const nested = path.join(tmp, 'a', 'b');
    fs.mkdirSync(nested, { recursive: true });
    process.chdir(nested);
    expect(findWdkProjectDir()).toBe(tmp);
    const ctx = resolveWdkContext(new cdk.App({ context: { 'wdk:stage': 'dev' } }));
    expect(ctx.prefix).toBe('acme');
  });

  it('errors when prefix or stage missing, and validates prefix', () => {
    process.chdir(tmp);
    expect(() => resolveWdkContext(new cdk.App())).toThrow(/wdk:prefix/);
    expect(() =>
      resolveWdkContext(new cdk.App({ context: { 'wdk:prefix': 'Acme' } }))
    ).toThrow(/stage/);
    expect(() =>
      resolveWdkContext(
        new cdk.App({ context: { 'wdk:prefix': '-bad-', 'wdk:stage': 'dev' } })
      )
    ).toThrow(/Invalid WDK prefix/);
    expect(isValidPrefix('acme')).toBe(true);
    expect(isValidPrefix('a-b-c')).toBe(true);
    expect(isValidPrefix('acme2')).toBe(false);
    expect(isValidPrefix('a'.repeat(16))).toBe(false);
  });

  it('reads wdk:inputs and default inputs file path', () => {
    fs.writeFileSync(path.join(tmp, 'wdk.inputs.dev.json'), JSON.stringify({ 'foundation.Foo': 'v' }));
    process.chdir(tmp);
    const app = new cdk.App({
      context: { 'wdk:prefix': 'acme', 'wdk:stage': 'dev', 'wdk:inputs': { 'a.b': 'x' } },
    });
    const ctx = resolveWdkContext(app);
    expect(ctx.inputs['a.b']).toBe('x');
    expect(ctx.inputsFile).toBe(path.join(tmp, 'wdk.inputs.dev.json'));
    expect(ctx.publishOutputs).toBe(false);
  });

  it('accepts wdk:inputs as a JSON string (how -c passes it) and rejects bad JSON', () => {
    process.chdir(tmp);
    const ctx = resolveWdkContext(
      new cdk.App({ context: { 'wdk:prefix': 'acme', 'wdk:stage': 'dev', 'wdk:inputs': '{"a.b":"x"}' } })
    );
    expect(ctx.inputs['a.b']).toBe('x');
    expect(() =>
      resolveWdkContext(new cdk.App({ context: { 'wdk:prefix': 'acme', 'wdk:stage': 'dev', 'wdk:inputs': '{bad' } }))
    ).toThrow(/Invalid JSON for -c wdk:inputs/);
  });

  it('publishOutputs parses from context', () => {
    process.chdir(tmp);
    const app = new cdk.App({
      context: { 'wdk:prefix': 'acme', 'wdk:stage': 'dev', 'wdk:publishOutputs': 'true' },
    });
    expect(resolveWdkContext(app).publishOutputs).toBe(true);
  });
});
