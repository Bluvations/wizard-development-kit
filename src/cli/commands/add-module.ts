import { Command } from 'commander';
import prompts from 'prompts';
import * as fs from 'fs';
import * as path from 'path';
import pc from 'picocolors';
import { spawn } from 'child_process';
import { DynamoDBClient, DescribeTableCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { fromIni } from '@aws-sdk/credential-providers';
import { getConfigTableName } from '../../lib/config-table';
import { findProject, loadStageConfig, ModuleConfig } from '../shared/project';

export function createAddModuleCommand(): Command {
  return new Command('add-module')
    .argument('<module-name>', 'Name of the module to add (bluvations/wdk-<name>)')
    .description('Add a module to the current project (clones bluvations/wdk-<name>)')
    .action(async (moduleName: string) => {
      const trimmed = moduleName.trim();
      if (!trimmed || !/^[a-z0-9-]+$/i.test(trimmed)) {
        console.log(pc.red('❌ Module name must contain only letters, numbers, and hyphens.'));
        return;
      }

      const project = findProject();
      if (!project) {
        console.log(pc.red('❌ No core.json found. Please run "conjure init" first.'));
        return;
      }
      const stages: string[] = project.core.stages || [];
      if (stages.length === 0) {
        console.log(pc.red('❌ No stages found in core.json.'));
        console.log(pc.gray('   Run "conjure add-stage" first.'));
        return;
      }

      const { stageName } = await prompts({
        type: 'select',
        name: 'stageName',
        message: 'Select a stage to configure this module for:',
        choices: stages.map((s) => ({ title: s, value: s })),
      });
      if (!stageName) return;

      const stageConfig = loadStageConfig(project, stageName);
      if (!stageConfig) {
        console.log(pc.red(`❌ Stage "${stageName}" not found.`));
        return;
      }

      const destDir = path.join(process.cwd(), trimmed);
      if (fs.existsSync(destDir)) {
        console.log(pc.red(`❌ Directory "${trimmed}" already exists.`));
        return;
      }

      const repoUrl = `https://github.com/bluvations/wdk-${trimmed}.git`;
      console.log(`📦 Adding module: ${pc.cyan(trimmed)}...`);
      console.log(pc.gray(`   Cloning ${repoUrl} (branch: main)`));

      const cloneOk = await new Promise<boolean>((resolve) => {
        const p = spawn('git', ['clone', '--branch', 'main', '--single-branch', repoUrl, trimmed], {
          cwd: process.cwd(),
          stdio: 'inherit',
          shell: false,
        });
        p.on('close', (code) => resolve(code === 0));
        p.on('error', () => resolve(false));
      });
      if (!cloneOk) {
        console.log(pc.red(`\n❌ Failed to add module "${trimmed}".`));
        console.log(pc.gray('   Verify the repository exists and you have access:'));
        console.log(pc.gray(`   bluvations/wdk-${trimmed} (branch: main)`));
        process.exit(1);
      }

      const moduleConfigPath = path.join(destDir, 'module-config.json');
      if (!fs.existsSync(moduleConfigPath)) {
        console.log(pc.yellow(`\n⚠️  module-config.json not found in ${trimmed}/. Skipping setup questions.`));
        console.log(pc.green(`\n✅ Module added: ${trimmed}/`));
        return;
      }

      const moduleConfig: ModuleConfig = JSON.parse(fs.readFileSync(moduleConfigPath, 'utf-8'));
      const setupQuestions = moduleConfig.setupQuestions || [];
      if (setupQuestions.length === 0) {
        console.log(pc.green(`\n✅ Module added: ${trimmed}/`));
        return;
      }

      console.log(pc.cyan(`\n🧩 Module setup for stage: ${stageName}`));

      const promptDefs = setupQuestions.map((q): prompts.PromptObject => {
        if (q.choices && q.choices.length > 0) {
          return {
            type: 'select',
            name: q.propertyName,
            message: q.message,
            choices: q.choices.map((c) => ({ title: c.name, value: c.value })),
          };
        }
        if (q.type === 'boolean') {
          return {
            type: 'confirm',
            name: q.propertyName,
            message: q.message,
            initial: Boolean(q.default),
          };
        }
        return {
          type: 'text',
          name: q.propertyName,
          message: q.message,
          initial: q.default === undefined ? undefined : String(q.default),
          validate: (input: string) => {
            if (q.type === 'number' && input.trim() !== '' && Number.isNaN(Number(input))) {
              return 'Please enter a valid number';
            }
            if (q.type === 'json' && input.trim() !== '') {
              try {
                JSON.parse(input);
              } catch {
                return 'Please enter valid JSON';
              }
            }
            return true;
          },
        };
      });

      const answers = await prompts(promptDefs);

      const tableName = getConfigTableName(project.core.projectPrefix, stageName);
      const client = new DynamoDBClient({
        region: stageConfig.region,
        credentials:
          stageConfig.awsProfile !== 'inherit' ? fromIni({ profile: stageConfig.awsProfile }) : undefined,
      });

      console.log(pc.cyan(`\n📝 Saving module setup to DynamoDB config table: ${tableName}`));
      try {
        await client.send(new DescribeTableCommand({ TableName: tableName }));
      } catch (e) {
        console.log(pc.red(`\n❌ DynamoDB config table not found or not accessible: ${tableName}`));
        console.log(pc.gray(`   ${(e as Error).message}`));
        console.log(pc.gray('   Fix: run "conjure add-stage" for this stage, then try again.'));
        process.exit(1);
      }

      const setupStackName = `${trimmed}.setup`;
      for (const q of setupQuestions) {
        const rawValue = answers[q.propertyName];
        const valueStr = typeof rawValue === 'string' ? rawValue : JSON.stringify(rawValue);
        try {
          await client.send(
            new PutItemCommand({
              TableName: tableName,
              Item: {
                stackName: { S: setupStackName },
                propertyName: { S: q.propertyName },
                value: { S: valueStr },
                type: { S: q.type },
              },
            })
          );
        } catch (e) {
          console.log(pc.red(`\n❌ Failed to write setup value "${q.propertyName}" to DynamoDB.`));
          console.log(pc.gray(`   ${(e as Error).message}`));
          process.exit(1);
        }
      }

      const merged = Array.from(
        new Set([
          ...(moduleConfig.requiredInputs || []),
          ...setupQuestions.map((q) => `${setupStackName}.${q.propertyName}`),
        ])
      );
      moduleConfig.requiredInputs = merged;
      fs.writeFileSync(moduleConfigPath, JSON.stringify(moduleConfig, null, 2));

      console.log(pc.green(`\n✅ Module added and configured: ${trimmed}/`));
    });
}
