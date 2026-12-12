import { Command } from 'commander';
import pc from 'picocolors';
import { requireProject, loadStageConfig, discoverModules, dependencyOrder } from '../shared/project';
import { runCdk } from '../shared/cdk';

async function runAction(
  action: 'synth' | 'deploy',
  stageName: string,
  moduleName: string
): Promise<void> {
  const verb = action === 'synth' ? '⚗️  Synthesizing' : '🚀 Deploying';
  console.log(`${verb} ${pc.cyan(moduleName)} ${action === 'synth' ? 'for' : 'to'} ${pc.cyan(stageName)}...\n`);

  const project = requireProject();
  const stageConfig = loadStageConfig(project, stageName);
  if (!stageConfig) {
    console.log(pc.red(`❌ Stage "${stageName}" not found.`));
    console.log(pc.gray(`   Available stages: ${(project.core.stages || []).join(', ')}`));
    process.exit(1);
  }

  const module = discoverModules(project.dir).find((m) => m.name === moduleName);
  if (!module) {
    console.log(pc.red(`❌ Module "${moduleName}" not found (no module-config.json).`));
    console.log(pc.gray('   Run "conjure create-module" or "conjure add-module <name>".'));
    process.exit(1);
  }

  console.log(pc.cyan('📋 Configuration:'));
  console.log(`   Project: ${project.core.projectPrefix}`);
  console.log(`   Stage: ${stageName}   Module: ${moduleName}`);
  console.log(`   Account: ${stageConfig.accountNumber}   Region: ${stageConfig.region}`);
  console.log(`   AWS Profile: ${stageConfig.awsProfile}`);
  if (module.config.requiredInputs?.length) {
    console.log(`   Required Inputs: ${module.config.requiredInputs.join(', ')}`);
  }

  const args = action === 'deploy' ? ['deploy', '--require-approval', 'never'] : ['synth'];
  const ok = await runCdk(module.dir, args, {
    prefix: project.core.projectPrefix,
    stage: stageName,
    stageConfig,
  });

  if (ok) {
    console.log(pc.green(`\n✅ ${action === 'synth' ? 'Synth' : 'Deployment'} successful!`));
  } else {
    console.log(pc.red(`\n❌ ${action === 'synth' ? 'Synth' : 'Deployment'} failed.`));
    process.exit(1);
  }
}

export function createSynthCommand(): Command {
  return new Command('synth')
    .argument('<stage>', 'Stage (e.g., dev, prod)')
    .argument('<module>', 'Module directory name')
    .description('Synthesize a module for a stage')
    .action((stage: string, module: string) => runAction('synth', stage, module));
}

export function createDeployCommand(): Command {
  return new Command('deploy')
    .argument('<stage>', 'Stage to deploy to (e.g., dev, prod)')
    .argument('<module>', 'Module to deploy')
    .description('Deploy a specific module to a stage')
    .action((stage: string, module: string) => runAction('deploy', stage, module));
}

export function createAllCommand(action: 'synth' | 'deploy'): Command {
  return new Command(`${action}-all`)
    .argument('<stage>', 'Stage to target')
    .description(`${action === 'synth' ? 'Synthesize' : 'Deploy'} all modules for a stage, in dependency order`)
    .action(async (stageName: string) => {
      console.log(`📚 ${action === 'synth' ? 'Synthesizing' : 'Deploying'} all modules for ${pc.cyan(stageName)}...\n`);

      const project = requireProject();
      const stageConfig = loadStageConfig(project, stageName);
      if (!stageConfig) {
        console.log(pc.red(`❌ Stage "${stageName}" not found.`));
        process.exit(1);
      }

      const modules = discoverModules(project.dir);
      if (modules.length === 0) {
        console.log(pc.yellow('⚠️  No modules found (directories with module-config.json).'));
        return;
      }

      let ordered;
      try {
        ordered = dependencyOrder(modules);
      } catch (e) {
        console.log(pc.red(`❌ ${(e as Error).message}`));
        process.exit(1);
      }

      console.log(pc.cyan(`   Order: ${ordered!.map((m) => m.name).join(' → ')}\n`));

      for (const m of ordered!) {
        console.log(pc.cyan(`\n── ${m.name} ──`));
        const args = action === 'deploy' ? ['deploy', '--require-approval', 'never'] : ['synth'];
        const ok = await runCdk(m.dir, args, {
          prefix: project.core.projectPrefix,
          stage: stageName,
          stageConfig,
        });
        if (!ok) {
          console.log(pc.red(`\n❌ ${action} failed on module "${m.name}". Stopping.`));
          process.exit(1);
        }
      }
      console.log(pc.green(`\n✅ All modules ${action === 'synth' ? 'synthesized' : 'deployed'}!`));
    });
}
