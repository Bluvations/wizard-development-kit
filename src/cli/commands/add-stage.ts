import { Command } from 'commander';
import prompts from 'prompts';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import pc from 'picocolors';
import { spawn } from 'child_process';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { fromIni } from '@aws-sdk/credential-providers';
import { findProject } from '../shared/project';

const AVAILABLE_STAGES = ['local', 'dev', 'test', 'prod'];

const AWS_REGIONS = [
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2',
  'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-central-1', 'eu-north-1',
  'ap-northeast-1', 'ap-northeast-2', 'ap-southeast-1', 'ap-southeast-2', 'ap-south-1',
  'ca-central-1', 'sa-east-1',
];

function getAwsProfiles(): string[] {
  const profiles: string[] = ['inherit'];
  const credentialsPath = path.join(os.homedir(), '.aws', 'credentials');
  if (fs.existsSync(credentialsPath)) {
    const matches = fs.readFileSync(credentialsPath, 'utf-8').match(/\[([^\]]+)\]/g);
    matches?.forEach((m) => {
      const name = m.replace(/[[\]]/g, '');
      if (name && name !== 'default') profiles.push(name);
    });
  }
  return profiles;
}

function getDefaultRegion(profile: string): string {
  try {
    const configPath = path.join(os.homedir(), '.aws', 'config');
    if (fs.existsSync(configPath)) {
      const content = fs.readFileSync(configPath, 'utf-8');
      const section = profile === 'inherit' ? '[default]' : `[profile ${profile}]`;
      const idx = content.indexOf(section);
      if (idx !== -1) {
        const after = content.substring(idx);
        const next = after.indexOf('[', 1);
        const body = next !== -1 ? after.substring(0, next) : after;
        const m = body.match(/region\s*=\s*([^\s\n]+)/);
        if (m?.[1]) return m[1];
      }
    }
  } catch {
    // default below
  }
  return 'us-east-1';
}

async function getAwsAccountNumber(profile: string, region: string): Promise<string> {
  try {
    const client = new STSClient({
      region,
      credentials: profile === 'inherit' ? undefined : fromIni({ profile }),
    });
    const resp = await client.send(new GetCallerIdentityCommand({}));
    return resp.Account || '';
  } catch {
    console.log(pc.yellow(`   ⚠️  Could not retrieve AWS account number for profile "${profile}"`));
    return '';
  }
}

function run(args: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn('npx', args, { env, stdio: 'inherit', shell: false, cwd });
    p.on('close', (code) => resolve(code === 0));
    p.on('error', () => resolve(false));
  });
}

export function createAddStageCommand(): Command {
  return new Command('add-stage')
    .description('Add a new stage configuration to the project')
    .action(async () => {
      console.log('🎯 Adding a new stage...\n');

      const project = findProject();
      if (!project) {
        console.log(pc.red('❌ Project not initialized. Please run "conjure init" first.'));
        return;
      }
      const { wdkDir, core: coreConfig } = project;
      const coreJsonPath = path.join(wdkDir, 'core.json');
      const existingStages: string[] = coreConfig.stages || [];
      const available = AVAILABLE_STAGES.filter((s) => !existingStages.includes(s));
      if (available.length === 0) {
        console.log(pc.yellow('⚠️  All stages have already been created.'));
        console.log(`   Existing stages: ${existingStages.join(', ')}`);
        return;
      }

      const awsProfiles = getAwsProfiles();
      const answers = await prompts([
        {
          type: 'select',
          name: 'stageName',
          message: 'Select a stage to add:',
          choices: available.map((s) => ({ title: s, value: s })),
        },
        {
          type: 'select',
          name: 'awsProfile',
          message: 'Select AWS profile to use:',
          choices: awsProfiles.map((p) => ({ title: p, value: p })),
        },
        {
          type: 'select',
          name: 'region',
          message: 'Select AWS region:',
          choices: AWS_REGIONS.map((r) => ({ title: r, value: r })),
          initial: 0,
        },
      ]);
      if (!answers.stageName) return;

      // Re-ask region with the profile's default region preselected.
      const defaultRegion = getDefaultRegion(answers.awsProfile);
      if (defaultRegion !== answers.region) {
        const regionIdx = AWS_REGIONS.indexOf(defaultRegion);
        const regionAnswer = await prompts({
          type: 'select',
          name: 'region',
          message: `Select AWS region (profile default: ${defaultRegion}):`,
          choices: AWS_REGIONS.map((r) => ({ title: r, value: r })),
          initial: regionIdx >= 0 ? regionIdx : 0,
        });
        if (!regionAnswer.region) return;
        answers.region = regionAnswer.region;
      }

      console.log(pc.cyan('\n   Retrieving AWS account number...'));
      const defaultAccount = await getAwsAccountNumber(answers.awsProfile, answers.region);
      const accountAnswer = await prompts({
        type: 'text',
        name: 'accountNumber',
        message: 'Enter AWS Account Number (12 digits):',
        initial: defaultAccount,
        validate: (input: string) =>
          /^\d{12}$/.test(input.trim()) ? true : 'Account number must be exactly 12 digits',
      });
      if (!accountAnswer.accountNumber) return;

      const timestamp = new Date().toLocaleString('en-US', {
        year: 'numeric', month: 'long', day: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
      });
      const stageConfig = {
        accountNumber: accountAnswer.accountNumber.trim(),
        region: answers.region,
        awsProfile: answers.awsProfile,
        addedBy: os.userInfo().username || 'unknown',
        addedAt: timestamp,
        lastUpdated: timestamp,
      };

      const env: NodeJS.ProcessEnv = { ...process.env, AWS_REGION: stageConfig.region };
      if (stageConfig.awsProfile !== 'inherit') {
        env.AWS_PROFILE = stageConfig.awsProfile;
      }
      const profileArgs =
        stageConfig.awsProfile !== 'inherit' ? ['--profile', stageConfig.awsProfile] : [];

      console.log(pc.cyan('\n🚀 Running CDK bootstrap...'));
      const bootOk = await run(
        ['cdk', 'bootstrap', `aws://${stageConfig.accountNumber}/${stageConfig.region}`, '--output', wdkDir, ...profileArgs],
        env,
        wdkDir
      );
      if (!bootOk) {
        console.log(pc.red('\n❌ CDK bootstrap failed. Stage not created.'));
        return;
      }
      console.log(pc.green('✅ CDK bootstrap completed'));

      console.log(pc.cyan('\n🏗️  Deploying foundation stack...'));
      console.log(pc.gray(`   Creating DynamoDB config table: ${coreConfig.projectPrefix}-${answers.stageName}-config`));

      const foundationApp = path.join(__dirname, '..', '..', 'lib', 'foundation', 'foundation-app.js');
      const deployOk = await run(
        [
          'cdk', 'deploy', `${coreConfig.projectPrefix}-${answers.stageName}-foundation`,
          '--require-approval', 'never',
          '--output', path.join(wdkDir, 'cdk.out'),
          '--app', `node ${foundationApp}`,
          '-c', `wdk:prefix=${coreConfig.projectPrefix}`,
          '-c', `wdk:stage=${answers.stageName}`,
          '-c', `wdk:account=${stageConfig.accountNumber}`,
          '-c', `wdk:region=${stageConfig.region}`,
          '-c', `wdk:publishOutputs=true`,
          '-c', `wdk:createdBy=${stageConfig.addedBy}`,
          ...profileArgs,
        ],
        env,
        wdkDir
      );
      if (!deployOk) {
        console.log(pc.red('\n❌ Foundation stack deployment failed. Stage not created.'));
        return;
      }
      console.log(pc.green('✅ Foundation stack deployed'));

      const stageFilePath = path.join(wdkDir, `${answers.stageName}.json`);
      fs.writeFileSync(stageFilePath, JSON.stringify(stageConfig, null, 2));
      console.log(`\n📝 Created ${stageFilePath}`);

      coreConfig.stages = [...existingStages, answers.stageName];
      fs.writeFileSync(coreJsonPath, JSON.stringify(coreConfig, null, 2));
      console.log(`✅ Updated core.json with stage: ${answers.stageName}`);

      console.log('\n✨ Stage added successfully!');
      console.log(`  Stage: ${answers.stageName}`);
      console.log(`  Account: ${stageConfig.accountNumber}`);
      console.log(`  Region: ${stageConfig.region}`);
      console.log(`  AWS Profile: ${stageConfig.awsProfile}`);
    });
}
