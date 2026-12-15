import { Command } from 'commander';
import prompts from 'prompts';
import * as path from 'path';
import pc from 'picocolors';
import { requireProject, loadStageConfig, discoverModules, dependencyOrder } from '../shared/project';
import { runCdk } from '../shared/cdk';

/**
 * Replaces the legacy cleanup script. Only ever destroys stacks named
 * `${prefix}-${stage}-*`: the named module, or every module in reverse
 * dependency order with the foundation last (extra confirmation).
 */
export function createDestroyCommand(): Command {
  return new Command('destroy')
    .argument('<stage>', 'Stage to destroy')
    .argument('[module]', 'Module to destroy (default: all modules, then the foundation)')
    .description('Destroy a module (or all modules) for a stage')
    .option('--dry-run', 'List what would be destroyed without deleting')
    .action(async (stageName: string, moduleName: string | undefined, opts: { dryRun?: boolean }) => {
      const project = requireProject();
      const stageConfig = loadStageConfig(project, stageName);
      if (!stageConfig) {
        console.log(pc.red(`❌ Stage "${stageName}" not found.`));
        process.exit(1);
      }
      const prefix = project.core.projectPrefix;

      // Build the destroy list: module stacks in reverse dependency order.
      const modules = discoverModules(project.dir);
      let orderedNames: string[];
      try {
        orderedNames = dependencyOrder(modules).map((m) => m.name);
      } catch (e) {
        console.log(pc.red(`❌ ${(e as Error).message}`));
        process.exit(1);
      }
      const destroyModules = moduleName
        ? modules.filter((m) => m.name === moduleName)
        : [...orderedNames].reverse().map((n) => modules.find((m) => m.name === n)!);

      if (moduleName && destroyModules.length === 0) {
        console.log(pc.red(`❌ Module "${moduleName}" not found.`));
        process.exit(1);
      }

      const stacks = destroyModules.map((m) => `${prefix}-${stageName}-${m.name}`);
      const includeFoundation = !moduleName;
      if (includeFoundation) {
        stacks.push(`${prefix}-${stageName}-foundation`);
      }

      console.log(pc.cyan('\n🧨 The following stacks would be destroyed:'));
      stacks.forEach((s) => console.log(`   - ${s}`));
      console.log(pc.gray('\nOnly stacks named ' + `${prefix}-${stageName}-* are touched.`));

      if (opts.dryRun) {
        console.log(pc.yellow('\n(dry run — nothing was destroyed)'));
        return;
      }

      const { confirm } = await prompts({
        type: 'confirm',
        name: 'confirm',
        message: `Really destroy ${stacks.length} stack(s) in stage "${stageName}"?`,
        initial: false,
      });
      if (!confirm) {
        console.log('Aborted.');
        return;
      }

      if (includeFoundation) {
        const { confirmFoundation } = await prompts({
          type: 'confirm',
          name: 'confirmFoundation',
          message:
            `Also destroy the foundation stack (${prefix}-${stageName}-foundation)? ` +
            'The stack is removed, but its KMS key, config table and access-logs bucket are retained (delete them manually if you no longer need them).',
          initial: false,
        });
        if (!confirmFoundation) {
          stacks.pop();
          console.log(pc.gray('   Foundation stack will be kept.'));
        }
      }

      for (const stack of stacks) {
        const mod = stack.replace(`${prefix}-${stageName}-`, '');
        const isFoundation = mod === 'foundation';
        console.log(pc.cyan(`\n── Destroying ${stack} ──`));
        const okRun = isFoundation
          ? await runCdk(project.wdkDir, ['destroy', stack, '--force'], {
              prefix,
              stage: stageName,
              stageConfig,
              extraArgs: [
                '--app',
                `node ${path.join(__dirname, '..', '..', 'lib', 'foundation', 'foundation-app.js')}`,
              ],
            })
          : await runCdk(
              modules.find((m) => m.name === mod)!.dir,
              ['destroy', '--force'],
              { prefix, stage: stageName, stageConfig }
            );
        if (!okRun) {
          console.log(pc.red(`\n❌ Destroy failed on "${stack}". Stopping.`));
          process.exit(1);
        }
      }

      console.log(pc.green('\n✅ Destroy complete.'));
    });
}
