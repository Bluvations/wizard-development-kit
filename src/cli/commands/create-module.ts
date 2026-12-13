import { Command } from 'commander';
import prompts from 'prompts';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import pc from 'picocolors';
import { findProject } from '../shared/project';

export function toKebabCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase();
}

function toPascalCase(str: string): string {
  return str
    .split(/[-_\s]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('');
}

export interface ScaffoldOptions {
  moduleName: string;
  description?: string;
  requiredInputs?: string[];
  projectDir?: string;
  /** Override for tests; defaults to the packaged templates/ directory. */
  templatesDir?: string;
}

/** Non-interactive scaffold — also used by tests. */
export function scaffoldModule(opts: ScaffoldOptions): string {
  const projectDir = opts.projectDir ?? process.cwd();
  const kebab = toKebabCase(opts.moduleName.trim());
  const pascal = toPascalCase(kebab);
  const moduleDir = path.join(projectDir, kebab);
  if (fs.existsSync(moduleDir)) {
    throw new Error(`Directory "${kebab}" already exists`);
  }
  fs.mkdirSync(moduleDir, { recursive: true });

  const templatesDir =
    opts.templatesDir ?? path.join(__dirname, '..', '..', '..', 'templates');
  const read = (f: string) => fs.readFileSync(path.join(templatesDir, f), 'utf-8');
  const fill = (s: string) =>
    s
      .replace(/\{\{MODULE_NAME_PASCAL\}\}/g, pascal)
      .replace(/\{\{MODULE_NAME_KEBAB\}\}/g, kebab)
      .replace(/\{\{MODULE_DESCRIPTION\}\}/g, opts.description ?? 'A WDK module')
      .replace(/\{\{CREATED_AT\}\}/g, new Date().toISOString())
      .replace(/\{\{CREATED_BY\}\}/g, os.userInfo().username || 'unknown')
      .replace(
        /\{\{REQUIRED_INPUTS_LIST\}\}/g,
        (opts.requiredInputs ?? []).length > 0
          ? opts.requiredInputs!.map((i) => `- \`${i}\``).join('\n')
          : 'None'
      );

  const config = JSON.parse(fill(read('module-config.template.json')));
  config.requiredInputs = opts.requiredInputs ?? [];

  const files: Record<string, string> = {
    [`${kebab}-app.ts`]: fill(read('module-app.template.ts')),
    [`${kebab}-stack.ts`]: fill(read('module-stack.template.ts')),
    'module-config.json': JSON.stringify(config, null, 2),
    'setup/hook.mjs': read('module-hook.template.mjs'),
    'cdk.json': fill(read('module-cdk.template.json')),
    'package.json': fill(read('module-package.template.json')),
    'tsconfig.json': fill(read('module-tsconfig.template.json')),
    'README.md': fill(read('module-readme.template.md')),
  };
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(moduleDir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  return moduleDir;
}

export function createCreateModuleCommand(): Command {
  return new Command('create-module')
    .description('Create a new WDK module with CDK infrastructure')
    .action(async () => {
      console.log('🎨 Creating a new WDK module...\n');

      const project = findProject();
      if (!project) {
        console.log(pc.red('❌ No wdk project found. Run "conjure init" first.'));
        return;
      }

      const answers = await prompts([
        {
          type: 'text',
          name: 'moduleName',
          message: 'Enter module name (e.g., "api-gateway", "database", "auth"):',
          validate: (input: string) => {
            const t = input.trim();
            if (!t) return 'Module name is required';
            if (!/^[a-z0-9-]+$/i.test(t)) return 'Only letters, numbers, and hyphens allowed';
            return true;
          },
          format: (v: string) => toKebabCase(v.trim()),
        },
        {
          type: 'text',
          name: 'description',
          message: 'Enter module description:',
          initial: 'A WDK module',
        },
        {
          type: 'text',
          name: 'requiredInputs',
          message: 'Enter required inputs from other stacks (comma-separated, e.g., "foundation.EncryptionKeyArn"):',
        },
      ]);
      if (!answers.moduleName) return;

      const requiredInputs = (answers.requiredInputs ?? '')
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);

      try {
        const moduleDir = scaffoldModule({
          moduleName: answers.moduleName,
          description: answers.description,
          requiredInputs,
          projectDir: project.dir,
        });
        const name = path.basename(moduleDir);
        console.log(pc.green(`\n✨ Module created: ${name}/`));
        console.log(`    ├── ${name}-stack.ts    (CDK stack)`);
        console.log(`    ├── ${name}-app.ts      (CDK app entry)`);
        console.log('    ├── module-config.json  (inputs/outputs/guided setup)');
        console.log('    ├── setup/hook.mjs      (optional setup hook — delete if unused)');
        console.log('    ├── cdk.json / package.json / tsconfig.json / README.md');
        console.log('\n🚀 Next Steps:');
        console.log(pc.gray(`  1. cd ${name} && npm install`));
        console.log(pc.gray(`  2. Edit ${name}-stack.ts to add your infrastructure`));
        console.log(pc.gray(`  3. Deploy with "conjure deploy <stage> ${name}" or plain cdk`));
        if (requiredInputs.length > 0) {
          console.log('\n📥 Required Inputs:');
          requiredInputs.forEach((i: string) => console.log(pc.yellow(`  - ${i}`)));
        }
      } catch (e) {
        console.log(pc.red(`❌ ${(e as Error).message}`));
      }
    });
}
