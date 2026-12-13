import { Command } from 'commander';
import prompts from 'prompts';
import * as fs from 'fs';
import * as path from 'path';
import pc from 'picocolors';
import { requireProject, loadStageConfig, ModuleConfig } from '../shared/project';
import {
  createConfigTableClient,
  loadSetupAnswers,
  stageCredentialsProvider,
} from '../shared/setup/persist';
import { readAnswersFile, runModuleSetup } from '../shared/setup/module-setup';
import { getConfigTableName } from '../../lib/config-table';

export function createConfigureCommand(): Command {
  return new Command('configure')
    .description('Re-run guided setup for a module that is already added')
    .argument('<module-dir>', 'module directory (relative to the project root)')
    .option('--stage <stage>', 'stage to configure the module for')
    .option('--answers <file>', 'JSON file with pre-filled setup answers')
    .option('--yes', 'accept current/default answers and skip the review')
    .action(async (moduleDirArg: string, options: { stage?: string; answers?: string; yes?: boolean }) => {
      const project = requireProject();
      const stageName = options.stage ?? (await pickStage(project.core.stages ?? []));
      if (!stageName) return;

      const stage = loadStageConfig(project, stageName);
      if (!stage) {
        console.log(pc.red(`❌ Stage "${stageName}" not found in wdk/`));
        return;
      }

      const moduleDir = path.resolve(project.dir, moduleDirArg);
      const configPath = path.join(moduleDir, 'module-config.json');
      if (!fs.existsSync(configPath)) {
        console.log(pc.red(`❌ No module-config.json in ${moduleDirArg}`));
        return;
      }
      const config: ModuleConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

      const client = createConfigTableClient(stage.region, stage.awsProfile);

      // Current answers become the prompt defaults; --answers overrides them.
      let initialDefaults: Record<string, unknown> | undefined;
      try {
        initialDefaults = await loadSetupAnswers(
          client,
          getConfigTableName(project.core.projectPrefix, stageName),
          config.moduleName
        );
      } catch (e) {
        console.log(pc.yellow(`⚠️  Could not read existing answers: ${(e as Error).message}`));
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
        moduleDir,
        moduleConfig: config,
        stage: stageName,
        prefix: project.core.projectPrefix,
        account: stage.accountNumber,
        region: stage.region,
        awsProfile: stage.awsProfile,
        credentials: stageCredentialsProvider(stage.awsProfile),
        presets,
        initialDefaults,
        yes: options.yes,
        client,
      });
      if (outcome === 'saved') {
        console.log(pc.green(`\n✅ "${config.moduleName}" reconfigured for stage "${stageName}".`));
      } else if (outcome === 'no-setup') {
        console.log(pc.dim(`Module "${config.moduleName}" has no setup questions.`));
      }
    });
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
