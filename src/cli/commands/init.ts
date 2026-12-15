import { Command } from 'commander';
import prompts from 'prompts';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import pc from 'picocolors';
import { spawn } from 'child_process';
import { isValidPrefix } from '../../lib/context';

const UNITS = ['days', 'weeks', 'months', 'years'] as const;

export function createInitCommand(): Command {
  return new Command('init')
    .description('Initialize a new Wizard project')
    .action(async () => {
      console.log('🔮 Initializing new Wizard project...\n');

      const wdkDir = path.join(process.cwd(), 'wdk');
      if (!fs.existsSync(wdkDir)) {
        fs.mkdirSync(wdkDir, { recursive: true });
        console.log('📁 Created wdk directory\n');
      }

      const coreJsonPath = path.join(wdkDir, 'core.json');
      if (fs.existsSync(coreJsonPath)) {
        console.log(pc.red('⚠️  Project has already been initialized.'));
        console.log(pc.red(`   Found existing core.json at: ${coreJsonPath}`));
        return;
      }

      console.log('ℹ️  The project prefix will be prepended to all resource names along with the stage.');
      console.log('   Example: widgetco-dev, widgetco-stg, widgetco-prod\n');

      const answers = await prompts([
        {
          type: 'text',
          name: 'projectPrefix',
          message: 'Enter a project prefix (max 15 characters, lowercase letters and hyphens only):',
          validate: (input: string) => {
            const trimmed = input.trim().toLowerCase();
            if (!trimmed) return 'Project prefix is required';
            if (!isValidPrefix(trimmed)) {
              return 'Max 15 chars, lowercase letters and hyphens, not starting or ending with a hyphen';
            }
            return true;
          },
          format: (v: string) => v.trim().toLowerCase(),
        },
        {
          type: 'text',
          name: 'developerName',
          message: 'Enter developer name:',
          initial: os.userInfo().username || '',
          validate: (input: string) => (input.trim() ? true : 'Developer name is required'),
        },
      ]);
      if (!answers.projectPrefix) return;

      console.log('\n📦 S3 Bucket Lifecycle Configuration');
      console.log('ℹ️  Default lifecycle policies for buckets created with WdkS3.\n');

      let deepArchiveUnit: string = 'months';
      const lifecycle = await prompts([
        {
          type: 'confirm',
          name: 'enableDeepArchive',
          message: 'Enable automatic transition to Deep Archive storage class?',
          initial: false,
        },
        {
          type: (prev: boolean) => (prev ? 'select' : null),
          name: 'deepArchiveUnit',
          message: 'Select the time unit for Deep Archive transition:',
          choices: UNITS.map((u) => ({ title: u[0].toUpperCase() + u.slice(1), value: u })),
          initial: 2,
          format: (v: string) => {
            deepArchiveUnit = v;
            return v;
          },
        },
        {
          type: (_prev: boolean, values: any) => (values.enableDeepArchive ? 'text' : null),
          name: 'deepArchiveValue',
          message: 'How many units before moving to Deep Archive?',
          initial: '12',
          validate: (input: string) => {
            const num = parseInt(input);
            if (isNaN(num) || num <= 0) return 'Please enter a positive number';
            const daysMap: Record<string, number> = { days: 1, weeks: 7, months: 31, years: 366 };
            if (num * daysMap[deepArchiveUnit] < 90) {
              return 'Deep Archive transition requires a minimum of 90 days (approximately 3 months)';
            }
            return true;
          },
        },
        {
          type: 'confirm',
          name: 'enableExpiration',
          message: 'Enable automatic deletion of old files?',
          initial: false,
        },
        {
          type: (prev: boolean) => (prev ? 'select' : null),
          name: 'expirationUnit',
          message: 'Select the time unit for file expiration:',
          choices: UNITS.map((u) => ({ title: u[0].toUpperCase() + u.slice(1), value: u })),
          initial: 3,
        },
        {
          type: (prev: boolean, values: any) => (values.enableExpiration ? 'text' : null),
          name: 'expirationValue',
          message: 'How many units before permanently deleting files?',
          initial: '7',
          validate: (input: string) =>
            !isNaN(parseInt(input)) && parseInt(input) > 0 ? true : 'Please enter a positive number',
        },
      ]);

      const coreConfig = {
        projectPrefix: answers.projectPrefix,
        initiatedAt: new Date().toLocaleString('en-US', {
          year: 'numeric', month: 'long', day: 'numeric',
          hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
        }),
        developerName: (answers.developerName ?? '').trim(),
        stages: [] as string[],
      };
      fs.writeFileSync(coreJsonPath, JSON.stringify(coreConfig, null, 2));
      console.log(`\n📝 Created ${coreJsonPath}`);

      const s3Defaults = {
        deepArchiveTransitionEnabled: !!lifecycle.enableDeepArchive,
        deepArchiveTransitionUnit: lifecycle.enableDeepArchive ? lifecycle.deepArchiveUnit : undefined,
        deepArchiveTransitionValue: lifecycle.enableDeepArchive ? parseInt(lifecycle.deepArchiveValue) : undefined,
        expirationEnabled: !!lifecycle.enableExpiration,
        expirationUnit: lifecycle.enableExpiration ? lifecycle.expirationUnit : undefined,
        expirationValue: lifecycle.enableExpiration ? parseInt(lifecycle.expirationValue) : undefined,
      };
      const s3DefaultsPath = path.join(wdkDir, 'wdk-s3-defaults.json');
      fs.writeFileSync(s3DefaultsPath, JSON.stringify(s3Defaults, null, 2));
      console.log(`📝 Created ${s3DefaultsPath}`);

      const packageJsonPath = path.join(process.cwd(), 'package.json');
      if (!fs.existsSync(packageJsonPath)) {
        fs.writeFileSync(
          packageJsonPath,
          JSON.stringify(
            {
              name: `${coreConfig.projectPrefix}-infrastructure`,
              version: '1.0.0',
              private: true,
              dependencies: {
                '@bluvations/wizard-development-kit': '^0.1.0',
                'aws-cdk': '^2.1149.0',
                'aws-cdk-lib': '^2',
                'constructs': '^10',
              },
            },
            null,
            2
          )
        );
        console.log(`📝 Created ${packageJsonPath}`);
      } else {
        console.log(pc.yellow('⚠️  package.json already exists, skipping creation'));
      }

      const tsconfigPath = path.join(process.cwd(), 'tsconfig.json');
      if (!fs.existsSync(tsconfigPath)) {
        fs.writeFileSync(
          tsconfigPath,
          JSON.stringify(
            {
              compilerOptions: {
                target: 'ES2020',
                module: 'commonjs',
                lib: ['ES2020'],
                declaration: true,
                strict: true,
                esModuleInterop: true,
                skipLibCheck: true,
                forceConsistentCasingInFileNames: true,
                resolveJsonModule: true,
                moduleResolution: 'node',
              },
              exclude: ['node_modules', 'cdk.out'],
            },
            null,
            2
          )
        );
        console.log(`📝 Created ${tsconfigPath}`);
      } else {
        console.log(pc.yellow('⚠️  tsconfig.json already exists, skipping creation'));
      }

      console.log('\n✨ Initialization complete!');
      console.log(`  Project Prefix: ${coreConfig.projectPrefix}`);
      console.log(`  Developer: ${coreConfig.developerName}`);

      console.log('\n📦 Installing dependencies...');
      const ok = await new Promise<boolean>((resolve) => {
        const p = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install'], { cwd: process.cwd(), stdio: 'inherit' });
        p.on('close', (code) => resolve(code === 0));
        p.on('error', () => resolve(false));
      });
      console.log(ok ? pc.green('✅ Dependencies installed!') : pc.yellow('⚠️  npm install failed — run it manually.'));

      console.log('\n📦 Next Steps:');
      console.log(pc.gray('  1. Run "conjure add-stage" to add your first deployment stage'));
      console.log(pc.gray('  2. Run "conjure create-module" or "conjure add-module <name>"'));
    });
}
