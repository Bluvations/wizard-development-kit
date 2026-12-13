import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { scaffoldModule } from '../src/cli/commands/create-module';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliEntry = path.join(repoRoot, 'dist', 'cli', 'index.js');

beforeAll(() => {
  if (!fs.existsSync(cliEntry)) {
    execFileSync('npm', ['run', 'build'], { cwd: repoRoot, stdio: 'inherit' });
  }
});

describe('CLI smoke', () => {
  it('--help lists all commands', () => {
    const out = execFileSync('node', [cliEntry, '--help'], { encoding: 'utf-8' });
    for (const cmd of [
      'init', 'add-stage', 'create-module', 'add-module', 'configure',
      'synth', 'deploy', 'synth-all', 'deploy-all', 'doctor', 'destroy',
    ]) {
      expect(out).toContain(cmd);
    }
  });

  it('parses subcommand arguments and options', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wdk-args-'));
    fs.mkdirSync(path.join(tmp, 'wdk'));
    fs.mkdirSync(path.join(tmp, 'api'));
    fs.writeFileSync(path.join(tmp, 'wdk', 'core.json'), JSON.stringify({ projectPrefix: 'acme', stages: ['dev'] }));
    fs.writeFileSync(
      path.join(tmp, 'wdk', 'dev.json'),
      JSON.stringify({ accountNumber: '111122223333', region: 'us-east-1', awsProfile: 'inherit' })
    );
    fs.writeFileSync(path.join(tmp, 'api', 'module-config.json'), JSON.stringify({ moduleName: 'api', requiredInputs: [] }));
    const run = (...args: string[]) =>
      execFileSync('node', [cliEntry, ...args], { cwd: tmp, encoding: 'utf-8', stdio: 'pipe' });

    const all = run('destroy', 'dev', '--dry-run');
    expect(all).toContain('acme-dev-api');
    expect(all).toContain('acme-dev-foundation');
    expect(all).toContain('dry run');

    const one = run('destroy', 'dev', 'api', '--dry-run');
    expect(one).toContain('acme-dev-api');
    expect(one).not.toContain('acme-dev-foundation');

    expect(run('destroy', '--help')).toContain('--dry-run');

    let failure = '';
    try {
      run('synth', 'prod', 'api');
    } catch (e) {
      failure = String((e as { stdout?: string }).stdout ?? '');
    }
    expect(failure).toContain('Stage "prod" not found');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('create-module scaffolds a module', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wdk-mod-'));
    const dir = scaffoldModule({
      moduleName: 'my-api',
      description: 'test module',
      requiredInputs: ['foundation.EncryptionKeyArn'],
      projectDir: tmp,
      templatesDir: path.join(repoRoot, 'templates'),
    });
    for (const f of [
      'my-api-app.ts', 'my-api-stack.ts', 'module-config.json',
      'cdk.json', 'package.json', 'tsconfig.json', 'README.md',
      'setup/hook.mjs',
    ]) {
      expect(fs.existsSync(path.join(dir, f)), f).toBe(true);
    }
    const config = JSON.parse(fs.readFileSync(path.join(dir, 'module-config.json'), 'utf-8'));
    expect(config.moduleName).toBe('my-api');
    expect(config.requiredInputs).toEqual(['foundation.EncryptionKeyArn']);
    const stackSrc = fs.readFileSync(path.join(dir, 'my-api-stack.ts'), 'utf-8');
    expect(stackSrc).toContain('class MyApiStack extends WdkModule');
    const appSrc = fs.readFileSync(path.join(dir, 'my-api-app.ts'), 'utf-8');
    expect(appSrc).toContain('resolveWdkContext');
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe('module repo naming', () => {
  it('prefers bluvations/conjure-<name>, then legacy wdk-<name>', async () => {
    const { moduleRepoCandidates } = await import('../src/cli/commands/add-module');
    expect(moduleRepoCandidates('amazon-connect-foundation')).toEqual([
      'https://github.com/bluvations/conjure-amazon-connect-foundation.git',
      'https://github.com/bluvations/wdk-amazon-connect-foundation.git',
    ]);
  });
});
