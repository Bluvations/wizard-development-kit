import { Command } from 'commander';
import pc from 'picocolors';
import { spawnSync } from 'child_process';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { DynamoDBClient, DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { fromIni } from '@aws-sdk/credential-providers';
import { getConfigTableName } from '../../lib/config-table';
import { findProject, loadStageConfig } from '../shared/project';

const ok = (msg: string) => console.log(pc.green(`  ✅ ${msg}`));
const warn = (msg: string) => console.log(pc.yellow(`  ⚠️  ${msg}`));
const fail = (msg: string) => console.log(pc.red(`  ❌ ${msg}`));

export function createDoctorCommand(): Command {
  return new Command('doctor')
    .description('Check WDK prerequisites (read-only)')
    .action(async () => {
      console.log('🩺 WDK doctor\n');
      let failures = 0;

      // Node version
      const major = parseInt(process.versions.node.split('.')[0]);
      if (major >= 20) {
        ok(`Node.js ${process.versions.node}`);
      } else {
        fail(`Node.js ${process.versions.node} — WDK requires Node 20+`);
        failures++;
      }

      // git
      const git = spawnSync('git', ['--version'], { encoding: 'utf-8' });
      if (git.status === 0) {
        ok(git.stdout.trim());
      } else {
        fail('git not found in PATH');
        failures++;
      }

      // Project
      const project = findProject();
      if (!project) {
        warn('No WDK project found (run "conjure init"); skipping stage checks');
        console.log(failures === 0 ? pc.green('\n✨ All good!') : pc.red(`\n❌ ${failures} problem(s) found`));
        if (failures > 0) process.exit(1);
        return;
      }
      ok(`WDK project at ${project.dir} (prefix: ${project.core.projectPrefix})`);

      const stages: string[] = project.core.stages || [];
      if (stages.length === 0) {
        warn('No stages configured yet (run "conjure add-stage")');
      }

      for (const stageName of stages) {
        console.log(pc.cyan(`\nStage ${stageName}:`));
        const stage = loadStageConfig(project, stageName);
        if (!stage) {
          fail(`wdk/${stageName}.json missing`);
          failures++;
          continue;
        }

        const creds =
          stage.awsProfile !== 'inherit' ? fromIni({ profile: stage.awsProfile }) : undefined;

        // AWS credentials
        try {
          const sts = new STSClient({ region: stage.region, credentials: creds });
          const id = await sts.send(new GetCallerIdentityCommand({}));
          ok(`AWS credentials (profile ${stage.awsProfile}) — account ${id.Account}`);
          if (id.Account && stage.accountNumber && id.Account !== stage.accountNumber) {
            warn(`Profile account ${id.Account} != stage account ${stage.accountNumber}`);
          }
        } catch (e) {
          fail(`AWS credentials for profile "${stage.awsProfile}": ${(e as Error).message}`);
          failures++;
          continue;
        }

        // CDK bootstrap stack
        try {
          const cfn = new CloudFormationClient({ region: stage.region, credentials: creds });
          await cfn.send(new DescribeStacksCommand({ StackName: 'CDKToolkit' }));
          ok('CDK bootstrap stack (CDKToolkit) present');
        } catch {
          fail(`CDKToolkit stack not found in ${stage.region} — run "cdk bootstrap" or "conjure add-stage"`);
          failures++;
        }

        // Config table
        const tableName = getConfigTableName(project.core.projectPrefix, stageName);
        try {
          const ddb = new DynamoDBClient({ region: stage.region, credentials: creds });
          await ddb.send(new DescribeTableCommand({ TableName: tableName }));
          ok(`Config table ${tableName} exists`);
        } catch {
          fail(`Config table ${tableName} not found — deploy the foundation stack ("conjure add-stage")`);
          failures++;
        }
      }

      console.log(failures === 0 ? pc.green('\n✨ All checks passed!') : pc.red(`\n❌ ${failures} problem(s) found`));
      if (failures > 0) process.exit(1);
    });
}
