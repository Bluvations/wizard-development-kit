import { Command } from 'commander';
import prompts from 'prompts';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import pc from 'picocolors';
import { requireProject, loadStageConfig, ModuleConfig } from '../shared/project';
import { createConfigTableClient, stageCredentialsProvider } from '../shared/setup/persist';
import { readAnswersFile, runModuleSetup } from '../shared/setup/module-setup';

export function createAddModuleCommand(): Command {
  return new Command('add-module')
    .description('Clone and register a module from bluvations/conjure-<name>')
    .argument('<name>', 'module name (clones github.com/bluvations/conjure-<name>)')
    .option('--stage <stage>', 'stage to configure the module for')
    .option('--answers <file>', 'JSON file with pre-filled setup answers')
    .option('--yes', 'accept defaults/recommendations and skip the review')
    .action(async (name: string, options: { stage?: string; answers?: string; yes?: boolean }) => {
      const project = requireProject();
      const stageName = options.stage ?? (await pickStage(project.core.stages ?? []));
      if (!stageName) return;

      const stage = loadStageConfig(project, stageName);
      if (!stage) {
        console.log(pc.red(`❌ Stage "${stageName}" not found in wdk/`));
        return;
      }

      const targetDir = path.join(project.dir, name);
      if (fs.existsSync(targetDir)) {
        console.log(pc.red(`❌ Directory "${name}" already exists`));
        return;
      }
      const repoUrl = resolveModuleRepoUrl(name);

      console.log(`📦 Cloning ${repoUrl}...`);
      const clone = spawnSync('git', ['clone', '--branch', 'main', '--single-branch', repoUrl, targetDir], { stdio: 'inherit' });
      if (clone.status !== 0) {
        console.log(pc.red('❌ git clone failed'));
        return;
      }

      const configPath = path.join(targetDir, 'module-config.json');
      if (!fs.existsSync(configPath)) {
        console.log(pc.red('❌ Cloned repo has no module-config.json — not a WDK module'));
        return;
      }
      const config: ModuleConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

      // Hooks import the module's own dependencies (e.g. AWS SDK clients),
      // so dependencies must be installed before setup runs.
      if (fs.existsSync(path.join(targetDir, 'package.json'))) {
        console.log(pc.dim('\n📥 Installing module dependencies (npm install)...'));
        const install = spawnSync('npm', ['install'], { cwd: targetDir, stdio: 'inherit' });
        if (install.status !== 0) {
          console.log(pc.red('❌ npm install failed in the module directory'));
          return;
        }
      }

      let presets: Record<string, unknown> | undefined;
      if (options.answers) {
        try {
          presets = readAnswersFile(options.answers);
        } catch (e) {
          console.log(pc.red(`❌ ${(e as Error).message}`));
          return;
        }
      }

      const outcome = await runModuleSetup({
        moduleDir: targetDir,
        moduleConfig: config,
        stage: stageName,
        prefix: project.core.projectPrefix,
        account: stage.accountNumber,
        region: stage.region,
        awsProfile: stage.awsProfile,
        credentials: stageCredentialsProvider(stage.awsProfile),
        presets,
        yes: options.yes,
        client: createConfigTableClient(stage.region, stage.awsProfile),
      });
      if (outcome === 'saved') {
        console.log(pc.green(`\n🎉 Module "${name}" added to stage "${stageName}"!`));
        console.log(pc.gray(`   Deploy with: conjure deploy ${stageName} ${name}`));
      } else if (outcome === 'no-setup') {
        console.log(pc.green(`\n🎉 Module "${name}" added (no setup questions).`));
      }
    });
}

/** Module repos are bluvations/conjure-<name>; older ones used bluvations/wdk-<name>. */
export function moduleRepoCandidates(name: string): string[] {
  return [`https://github.com/bluvations/conjure-${name}.git`, `https://github.com/bluvations/wdk-${name}.git`];
}

function resolveModuleRepoUrl(name: string): string {
  const [preferred, legacy] = moduleRepoCandidates(name);
  const probe = (url: string) =>
    spawnSync('git', ['ls-remote', '--exit-code', '--heads', url, 'main'], {
      stdio: 'ignore',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }).status === 0;
  if (probe(preferred)) return preferred;
  return probe(legacy) ? legacy : preferred;
}

async function pickStage(stages: string[]): Promise<string | undefined> {
  if (stages.length === 1) return stages[0];
  const { stage } = await prompts({
    type: 'select',
    name: 'stage',
    message: 'Select stage to configure:',
    choices: stages.map((s) => ({ title: s, value: s })),
  });
  return stage;
}
