import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as cdk from 'aws-cdk-lib';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveInputs } from '../src/lib/inputs';
import { WdkContext } from '../src/lib/context';

vi.mock('../src/lib/config-table', () => ({
  getConfigTableName: (p: string, s: string) => `wdk-${p}-${s}-config`,
  loadConfigFromDynamoDB: vi.fn(async (_t: string, keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, `ddb-${k}`]))
  ),
}));

const baseCtx = (over: Partial<WdkContext> = {}): WdkContext => ({
  prefix: 'acme',
  stage: 'dev',
  inputs: {},
  publishOutputs: false,
  ...over,
});

describe('resolveInputs', () => {
  let tmp: string;
  let origCwd: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wdk-in-'));
    origCwd = process.cwd();
    process.chdir(tmp);
  });
  afterEach(() => {
    process.chdir(origCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('context inputs win over file and table', async () => {
    fs.writeFileSync(
      path.join(tmp, 'inputs.json'),
      JSON.stringify({ 'a.b': 'file', 'c.d': 'file' })
    );
    const ctx = baseCtx({
      inputs: { 'a.b': 'ctx' },
      inputsFile: path.join(tmp, 'inputs.json'),
      configSource: 'dynamodb',
      region: 'us-east-1',
    });
    const out = await resolveInputs(new cdk.App(), ['a.b', 'c.d'], ctx);
    expect(out).toEqual({ 'a.b': 'ctx', 'c.d': 'file' });
  });

  it('stores non-string file/context values as JSON so they round-trip', async () => {
    fs.writeFileSync(
      path.join(tmp, 'inputs.json'),
      JSON.stringify({ 'm.setup.list': ['a', 'b'], 'm.setup.flag': false, 'm.setup.n': 24 })
    );
    const ctx = baseCtx({ inputs: { 'm.setup.obj': { k: 1 } }, inputsFile: path.join(tmp, 'inputs.json') });
    const out = await resolveInputs(new cdk.App(), ['m.setup.list', 'm.setup.flag', 'm.setup.n', 'm.setup.obj'], ctx);
    expect(out).toEqual({
      'm.setup.list': '["a","b"]',
      'm.setup.flag': 'false',
      'm.setup.n': '24',
      'm.setup.obj': '{"k":1}',
    });
  });

  it('file wins over table', async () => {
    fs.writeFileSync(path.join(tmp, 'inputs.json'), JSON.stringify({ 'a.b': 'file' }));
    const ctx = baseCtx({
      inputsFile: path.join(tmp, 'inputs.json'),
      configSource: 'dynamodb',
      region: 'us-east-1',
    });
    const out = await resolveInputs(new cdk.App(), ['a.b', 'x.y'], ctx);
    expect(out['a.b']).toBe('file');
    expect(out['x.y']).toBe('ddb-x.y');
  });

  it('table is only consulted when configSource=dynamodb', async () => {
    const { loadConfigFromDynamoDB } = await import('../src/lib/config-table');
    const ctx = baseCtx({ region: 'us-east-1' }); // configSource off
    await expect(resolveInputs(new cdk.App(), ['a.b'], ctx)).rejects.toThrow(/a\.b/);
    expect(loadConfigFromDynamoDB).not.toHaveBeenCalled();
  });

  it('default inputs file wdk.inputs.<stage>.json is picked up', async () => {
    fs.writeFileSync(path.join(tmp, 'wdk.inputs.dev.json'), JSON.stringify({ 'a.b': 'v' }));
    const app = new cdk.App({ context: { 'wdk:prefix': 'acme', 'wdk:stage': 'dev' } });
    // Resolve inputsFile the same way resolveWdkContext does:
    const { resolveWdkContext } = await import('../src/lib/context');
    const ctx = resolveWdkContext(app);
    const out = await resolveInputs(app, ['a.b'], ctx);
    expect(out['a.b']).toBe('v');
  });

  it('aggregates all missing keys in one error', async () => {
    const ctx = baseCtx({});
    await expect(resolveInputs(new cdk.App(), ['a.b', 'c.d', 'e.f'], ctx)).rejects.toThrow(
      /a\.b.*c\.d.*e\.f/s
    );
    await expect(resolveInputs(new cdk.App(), ['a.b'], ctx)).rejects.toThrow(/wdk:inputs/);
    await expect(resolveInputs(new cdk.App(), ['a.b'], ctx)).rejects.toThrow(/inputs file/);
    await expect(resolveInputs(new cdk.App(), ['a.b'], ctx)).rejects.toThrow(/config table/i);
  });
});
