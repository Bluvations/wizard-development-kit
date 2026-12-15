import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as cdk from 'aws-cdk-lib';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { evaluateCondition } from '../src/cli/shared/setup/conditions';
import { normalizeSetup, validateSetupSchema } from '../src/cli/shared/setup/schema';
import { runSetup } from '../src/cli/shared/setup/runner';
import { loadSetupHook } from '../src/cli/shared/setup/hook';
import { FakePrompter } from '../src/cli/shared/setup/prompter';
import {
  mergeSetupRequiredInputs,
  parseSetupValue,
  serializeSetupValue,
  writeSetupAnswers,
} from '../src/cli/shared/setup/persist';
import { runModuleSetup } from '../src/cli/shared/setup/module-setup';
import { WdkModule } from '../src/lib/wdk-module';
import { NormalizedSetup, SetupContext, SetupHook } from '../src/lib/setup-types';
import { ModuleConfig } from '../src/cli/shared/project';

const quietUi = {
  info: () => {},
  warn: () => {},
  success: () => {},
  note: () => {},
  table: () => {},
};

function ctx(): Omit<SetupContext, 'answers'> {
  return {
    moduleName: 'mod',
    moduleDir: '/tmp/mod',
    stage: 'dev',
    prefix: 'acme',
    ui: quietUi,
  };
}

const baseStep = (questions: NormalizedSetup['steps'][0]['questions']) => ({
  id: 's1',
  title: 'Step one',
  questions,
});

describe('evaluateCondition', () => {
  const a = { mode: 'x', count: 3, flags: ['a', 'b'], off: false };

  it('equals / notEquals / in / includes / truthy', () => {
    expect(evaluateCondition({ property: 'mode', equals: 'x' }, a)).toBe(true);
    expect(evaluateCondition({ property: 'mode', equals: 'y' }, a)).toBe(false);
    expect(evaluateCondition({ property: 'mode', notEquals: 'y' }, a)).toBe(true);
    expect(evaluateCondition({ property: 'count', in: [1, 3] }, a)).toBe(true);
    expect(evaluateCondition({ property: 'count', in: [1, 2] }, a)).toBe(false);
    expect(evaluateCondition({ property: 'flags', includes: 'b' }, a)).toBe(true);
    expect(evaluateCondition({ property: 'flags', includes: 'c' }, a)).toBe(false);
    expect(evaluateCondition({ property: 'off', truthy: false }, a)).toBe(true);
    expect(evaluateCondition({ property: 'mode', truthy: true }, a)).toBe(true);
  });

  it('all / any / nested', () => {
    expect(
      evaluateCondition(
        { all: [{ property: 'mode', equals: 'x' }, { property: 'count', in: [3] }] },
        a
      )
    ).toBe(true);
    expect(
      evaluateCondition(
        { any: [{ property: 'mode', equals: 'y' }, { any: [{ property: 'flags', includes: 'a' }] }] },
        a
      )
    ).toBe(true);
    expect(evaluateCondition({ property: 'mode' }, a)).toBe(true);
  });

  it('unknown property is falsy', () => {
    expect(evaluateCondition({ property: 'nope', equals: 1 }, a)).toBe(false);
    expect(evaluateCondition({ property: 'nope' }, a)).toBe(false);
    expect(evaluateCondition({ property: 'nope', truthy: true }, a)).toBe(false);
  });
});

describe('setup schema', () => {
  it('normalizes legacy setupQuestions into one step', () => {
    const s = normalizeSetup({
      moduleName: 'm',
      setupQuestions: [
        { propertyName: 'a', message: 'A?', type: 'string' },
        { propertyName: 'b', message: 'B?', type: 'boolean', default: true },
      ],
    } as ModuleConfig);
    expect(s.steps).toHaveLength(1);
    expect(s.steps[0].title).toBe('Module setup');
    expect(s.steps[0].questions[0]).toMatchObject({ propertyName: 'a', type: 'text' });
    expect(s.steps[0].questions[1]).toMatchObject({ type: 'boolean', default: true });
  });

  it('normalizes a v2 setup block', () => {
    const s = normalizeSetup({
      moduleName: 'm',
      setup: {
        version: 2,
        intro: ['hi'],
        hook: 'setup/hook.mjs',
        steps: [{ id: 'x', title: 'X', questions: [] }],
      },
    });
    expect(s.intro).toEqual(['hi']);
    expect(s.hook).toBe('setup/hook.mjs');
    expect(s.steps[0].id).toBe('x');
  });

  it('accepts an array of recommended values on multiselect, rejects unknown ones', () => {
    const q = (recommended: unknown) => ({
      steps: [{ id: 's', title: 'S', questions: [{ propertyName: 'm', type: 'multiselect' as const, message: 'm?',
        choices: [{ name: 'A', value: 'a' }, { name: 'B', value: 'b' }], recommended }] }],
    });
    expect(validateSetupSchema(q(['a', 'b']))).toEqual([]);
    expect(validateSetupSchema(q(['a', 'z'])).join()).toMatch(/recommended value is not among its choices/);
  });

  it('reports schema errors', () => {
    const errors = validateSetupSchema({
      steps: [
        {
          id: 's1',
          title: 'A',
          questions: [
            { propertyName: 'a', type: 'text', message: 'a' },
            { propertyName: 'a', type: 'text', message: 'dup' },
            { propertyName: 'sel', type: 'select', message: 's' },
            {
              propertyName: 'rec',
              type: 'select',
              message: 'r',
              choices: [{ name: 'one', value: 1 }],
              recommended: 2,
            },
            {
              propertyName: 'cond',
              type: 'text',
              message: 'c',
              when: { property: 'ghost', equals: 1 },
            },
            {
              propertyName: 'rx',
              type: 'text',
              message: 'r',
              validate: { pattern: '([' },
            },
          ],
        },
      ],
    });
    const joined = errors.join('\n');
    expect(joined).toContain('Duplicate propertyName "a"');
    expect(joined).toContain('select requires non-empty "choices"');
    expect(joined).toContain('recommended value is not among its choices');
    expect(joined).toContain('unknown property "ghost"');
    expect(joined).toContain('invalid validate.pattern');
  });
});

describe('runSetup', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    spy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => spy.mockRestore());

  const textQ = (name: string, extra = {}) => ({
    propertyName: name,
    type: 'text' as const,
    message: `${name}?`,
    ...extra,
  });

  it('when-skipped questions and steps produce null', async () => {
    const setup: NormalizedSetup = {
      steps: [
        baseStep([textQ('mode'), textQ('extra', { when: { property: 'mode', equals: 'b' } })]),
        {
          id: 's2',
          title: 'Skipped',
          when: { property: 'mode', equals: 'b' },
          questions: [textQ('never')],
        },
      ],
    };
    const res = await runSetup({
      setup,
      ctx: ctx(),
      prompter: new FakePrompter(['a', 'save']),
    });
    expect(res).not.toBeNull();
    expect(res!.answers.mode).toBe('a');
    expect(res!.answers.extra).toBeNull();
    expect(res!.answers.never).toBeNull();
  });

  it('hook set values are saved and drive conditions', async () => {
    const hook: SetupHook = {
      beforeStep: async (id) =>
        id === 's1' ? { set: { arn: 'arn:aws:connect:us-east-1:1:i/1' } } : undefined,
    };
    const setup: NormalizedSetup = {
      steps: [
        baseStep([textQ('mode')]),
        {
          id: 's2',
          title: 'Two',
          questions: [textQ('detail', { when: { property: 'arn', truthy: true } })],
        },
      ],
    };
    const res = await runSetup({
      setup,
      hook,
      ctx: ctx(),
      prompter: new FakePrompter(['x', 'found!', 'save']),
    });
    expect(res!.answers.arn).toBe('arn:aws:connect:us-east-1:1:i/1');
    expect(res!.answers.detail).toBe('found!');
    expect(res!.setKeys).toContain('arn');
  });

  it('hook defaults override question defaults', async () => {
    const hook: SetupHook = {
      beforeStep: async () => ({ defaults: { size: 42 } }),
    };
    const prompter = new FakePrompter([undefined, 'save']);
    await runSetup({
      setup: { steps: [baseStep([{ ...textQ('size', { default: 1 }), type: 'number' as const }])] },
      hook,
      ctx: ctx(),
      prompter,
    });
    expect(prompter.asked[0].initial).toBe(42);
  });

  it('async validate rejects then accepts', async () => {
    const calls: unknown[] = [];
    const hook: SetupHook = {
      validate: async (_p, v) => {
        calls.push(v);
        return v === 'bad' ? 'that ARN does not exist' : true;
      },
    };
    const res = await runSetup({
      setup: { steps: [baseStep([textQ('arn')])] },
      hook,
      ctx: ctx(),
      prompter: new FakePrompter(['bad', 'good', 'save']),
    });
    expect(calls).toEqual(['bad', 'good']);
    expect(res!.answers.arn).toBe('good');
  });

  it('review "Edit a step" reruns only that step', async () => {
    const setup: NormalizedSetup = {
      steps: [
        baseStep([textQ('one')]),
        { id: 's2', title: 'Two', questions: [textQ('two')] },
      ],
    };
    const prompter = new FakePrompter(['first', 'second', 'edit', 's2', 'edited', 'save']);
    const res = await runSetup({ setup, ctx: ctx(), prompter });
    expect(res!.answers.one).toBe('first');
    expect(res!.answers.two).toBe('edited');
    // 'one' was prompted once (not re-prompted during the edit)
    expect(prompter.asked.filter((q) => q.name === 'one')).toHaveLength(1);
  });

  it('step conditions are evaluated when the step is reached', async () => {
    const setup: NormalizedSetup = {
      steps: [
        { id: 's1', title: 'One', questions: [{ propertyName: 'profiles', type: 'boolean', message: 'p?' }] },
        { id: 's2', title: 'Cases', when: { property: 'profiles', truthy: true }, questions: [textQ('cases')] },
      ],
    };
    const res = await runSetup({ setup, ctx: ctx(), prompter: new FakePrompter([true, 'yes-cases', 'save']) });
    expect(res!.answers.cases).toBe('yes-cases');
    const res2 = await runSetup({ setup, ctx: ctx(), prompter: new FakePrompter([false, 'save']) });
    expect(res2!.answers.cases).toBeNull();
  });

  it('editing a step reconciles later conditional answers', async () => {
    const setup: NormalizedSetup = {
      steps: [
        { id: 's1', title: 'Mode', questions: [{ propertyName: 'mode', type: 'select', message: 'm?', choices: [{ name: 'A', value: 'a' }, { name: 'B', value: 'b' }] }] },
        { id: 's2', title: 'Details', questions: [textQ('aOnly', { when: { property: 'mode', equals: 'a' } }), textQ('bOnly', { when: { property: 'mode', equals: 'b' } })] },
      ],
    };
    // choose a, answer aOnly, then edit step 1 to b -> aOnly cleared, bOnly asked
    const prompter = new FakePrompter(['a', 'alpha', 'edit', 's1', 'b', 'beta', 'save']);
    const res = await runSetup({ setup, ctx: ctx(), prompter });
    expect(res!.answers).toMatchObject({ mode: 'b', aOnly: null, bOnly: 'beta' });
  });

  it('Cancel saves nothing (returns null)', async () => {
    const res = await runSetup({
      setup: { steps: [baseStep([textQ('x')])] },
      ctx: ctx(),
      prompter: new FakePrompter(['v', 'cancel']),
    });
    expect(res).toBeNull();
  });

  it('default precedence: initialDefaults > hook defaults > recommended > default', async () => {
    const mk = (init: unknown, hookDef: unknown) => {
      const hook: SetupHook | undefined = hookDef
        ? { beforeStep: async () => ({ defaults: { q: hookDef } }) }
        : undefined;
      const prompter = new FakePrompter([undefined, 'save']);
      return runSetup({
        setup: {
          steps: [baseStep([textQ('q', { default: 'd', recommended: 'r' })])],
        },
        hook,
        ctx: ctx(),
        prompter,
        initialDefaults: init === undefined ? {} : { q: init },
      }).then(() => prompter.asked[0].initial);
    };
    expect(await mk('i', 'h')).toBe('i');
    expect(await mk(undefined, 'h')).toBe('h');
    expect(await mk(undefined, undefined)).toBe('r');
    // no recommended → question default
    const p2 = new FakePrompter([undefined, 'save']);
    await runSetup({
      setup: { steps: [baseStep([textQ('q', { default: 'd' })])] },
      ctx: ctx(),
      prompter: p2,
    });
    expect(p2.asked[0].initial).toBe('d');
  });

  it('--yes uses computed defaults and skips the review', async () => {
    const prompter = new FakePrompter([]);
    const res = await runSetup({
      setup: { steps: [baseStep([textQ('a', { default: 'A' })])] },
      ctx: ctx(),
      prompter,
      yes: true,
    });
    expect(res!.answers.a).toBe('A');
    expect(prompter.asked).toHaveLength(0);
  });

  it('presets are never prompted', async () => {
    const prompter = new FakePrompter(['save']);
    const res = await runSetup({
      setup: { steps: [baseStep([textQ('a')])] },
      ctx: ctx(),
      prompter,
      presets: { a: 'preset' },
    });
    expect(res!.answers.a).toBe('preset');
    expect(prompter.asked.map((q) => q.name)).toEqual(['review']);
  });
});

describe('setup hooks', () => {
  it('loads a fixture .mjs and catches hook errors', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wdk-hook-'));
    fs.writeFileSync(
      path.join(dir, 'hook.mjs'),
      `export async function beforeStep(id, ctx) {
        if (id === 'boom') throw new Error('kaboom');
        return { set: { fromHook: 'yes-' + ctx.prefix } };
      }
      export async function validate() { return true; }
      export async function afterSetup() { return { set: { done: true } }; }
      export const notAFunction = 1;
      `
    );
    const hook = await loadSetupHook(dir, 'hook.mjs');
    expect(typeof hook?.beforeStep).toBe('function');
    expect(typeof hook?.validate).toBe('function');
    expect(typeof hook?.afterSetup).toBe('function');
    expect((hook as Record<string, unknown>)?.notAFunction).toBeUndefined();

    const res = await hook!.beforeStep!('s1', ctx() as unknown as SetupContext);
    expect(res).toMatchObject({ set: { fromHook: 'yes-acme' } });
    await expect(hook!.beforeStep!('boom', ctx() as unknown as SetupContext)).rejects.toThrow('kaboom');
    await expect(loadSetupHook(dir, 'missing.mjs')).rejects.toThrow('not found');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('persistence', () => {
  it('serializes values', () => {
    expect(serializeSetupValue('s')).toBe('s');
    expect(serializeSetupValue(true)).toBe('true');
    expect(serializeSetupValue(7)).toBe('7');
    expect(serializeSetupValue(['a'])).toBe('["a"]');
    expect(serializeSetupValue({ k: 1 })).toBe('{"k":1}');
    expect(serializeSetupValue(null)).toBe('null');
    expect(parseSetupValue('true')).toBe(true);
    expect(parseSetupValue('["a"]')).toEqual(['a']);
    expect(parseSetupValue('plain')).toBe('plain');
  });

  it('merges requiredInputs', () => {
    expect(
      mergeSetupRequiredInputs(['foundation.EncryptionKeyArn'], 'mod', ['a', 'b'])
    ).toEqual(['foundation.EncryptionKeyArn', 'mod.setup.a', 'mod.setup.b']);
    expect(mergeSetupRequiredInputs(['mod.setup.a'], 'mod', ['a'])).toEqual(['mod.setup.a']);
  });

  it('writes items under <module>.setup', async () => {
    const sent: unknown[] = [];
    const client = {
      send: async (c: unknown) => {
        sent.push(c);
        return {};
      },
    };
    const n = await writeSetupAnswers(client, 'tbl', 'mod', { a: 'x', n: null, arr: [1] });
    expect(n).toBe(3);
    const items = sent.map((c) => (c as { input: { Item: Record<string, { S: string }> } }).input.Item);
    expect(items[0].stackName.S).toBe('mod.setup');
    expect(items[1].value.S).toBe('null');
    expect(items[2].value.S).toBe('[1]');
  });
});

describe('runModuleSetup', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    spy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => spy.mockRestore());

  it('runs setup against a fixture module with a stubbed client', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wdk-setup-'));
    const config: ModuleConfig = {
      moduleName: 'fixture',
      requiredInputs: [],
      setup: {
        version: 2,
        steps: [
          { id: 's1', title: 'One', questions: [{ propertyName: 'a', type: 'text', message: 'a?' }] },
        ],
      },
    };
    fs.writeFileSync(path.join(dir, 'module-config.json'), JSON.stringify(config));
    const sent: unknown[] = [];
    const outcome = await runModuleSetup({
      moduleDir: dir,
      moduleConfig: config,
      stage: 'dev',
      prefix: 'acme',
      presets: { a: 'answered' },
      yes: true,
      prompter: new FakePrompter(),
      client: { send: async (c: unknown) => (sent.push(c), {}) },
    });
    expect(outcome).toBe('saved');
    expect(sent).toHaveLength(1);
    const updated = JSON.parse(
      fs.readFileSync(path.join(dir, 'module-config.json'), 'utf-8')
    ) as ModuleConfig;
    expect(updated.requiredInputs).toContain('fixture.setup.a');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('saves required hook-only setup keys as null when the hook did not set them', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wdk-setup-'));
    const config: ModuleConfig = {
      moduleName: 'fixture',
      requiredInputs: ['fixture.setup.a', 'fixture.setup.hookOnly', 'foundation.X'],
      setup: { version: 2, steps: [{ id: 's1', title: 'One', questions: [{ propertyName: 'a', type: 'text', message: 'a?' }] }] },
    };
    fs.writeFileSync(path.join(dir, 'module-config.json'), JSON.stringify(config));
    const sent: any[] = [];
    await runModuleSetup({
      moduleDir: dir, moduleConfig: config, stage: 'dev', prefix: 'acme',
      presets: { a: 'x' }, yes: true, prompter: new FakePrompter(),
      client: { send: async (c: unknown) => (sent.push(c), {}) },
    });
    const props = sent.flatMap((c) => JSON.stringify(c).match(/"propertyName":\{"S":"([^"]+)"/g) ?? []);
    expect(props.join()).toContain('hookOnly');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('WdkModule.getSetup', () => {
  class SetupReader extends WdkModule {
    declare public read: Record<string, unknown>;
    protected initialize(): void {
      this.read = {
        flag: this.getSetup('flag', false),
        list: this.getSetup('list', [] as string[]),
        missing: this.getSetup('missing', 'fb'),
        nil: this.getSetup('nil', 'fb'),
        raw: this.getSetup('raw', ''),
      };
    }
  }
  const make = (loadedConfig: Record<string, string>) => {
    const app = new cdk.App();
    return new SetupReader(app, 'x', {
      prefixName: 'acme',
      stageName: 'dev',
      moduleName: 'mod',
      loadedConfig,
    });
  };

  it('parses typed values and falls back', () => {
    const stack = make({
      'mod.setup.flag': 'true',
      'mod.setup.list': '["a","b"]',
      'mod.setup.nil': 'null',
      'mod.setup.raw': 'not json {',
    });
    expect(stack.read.flag).toBe(true);
    expect(stack.read.list).toEqual(['a', 'b']);
    expect(stack.read.missing).toBe('fb');
    expect(stack.read.nil).toBe('fb');
    expect(stack.read.raw).toBe('not json {');
  });
});

describe('compiled hook loader (dist)', () => {
  const distHook = path.join(__dirname, '..', 'dist', 'cli', 'shared', 'setup', 'hook.js');
  it.skipIf(!fs.existsSync(distHook))('loads an .mjs hook from the compiled CommonJS build', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wdk-disthook-'));
    fs.writeFileSync(path.join(dir, 'hook.mjs'), 'export async function validate() { return "ok-from-esm"; }');
    const script = `require(${JSON.stringify(distHook)}).loadSetupHook(${JSON.stringify(dir)}, 'hook.mjs')
      .then((h) => h.validate()).then((v) => process.stdout.write(String(v)))
      .catch((e) => { process.stdout.write('ERR ' + e.message); });`;
    const out = require('child_process').execFileSync(process.execPath, ['-e', script]).toString();
    expect(out).toBe('ok-from-esm');
  });
});
