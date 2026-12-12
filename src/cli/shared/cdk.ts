import { spawn } from 'child_process';
import { StageConfig } from '../../lib/context';

/**
 * Run `npx cdk ...` in a module directory with the WDK context the library
 * understands. Streams output; resolves false on non-zero exit.
 */
export function runCdk(
  moduleDir: string,
  cdkArgs: string[],
  opts: {
    prefix: string;
    stage: string;
    stageConfig: StageConfig;
    extraContext?: Record<string, string>;
    extraArgs?: string[];
  }
): Promise<boolean> {
  const contextArgs: string[] = [
    '-c', `wdk:prefix=${opts.prefix}`,
    '-c', `wdk:stage=${opts.stage}`,
    '-c', `wdk:configSource=dynamodb`,
    '-c', `wdk:publishOutputs=true`,
  ];
  if (opts.stageConfig.accountNumber) {
    contextArgs.push('-c', `wdk:account=${opts.stageConfig.accountNumber}`);
  }
  if (opts.stageConfig.region) {
    contextArgs.push('-c', `wdk:region=${opts.stageConfig.region}`);
  }
  for (const [k, v] of Object.entries(opts.extraContext ?? {})) {
    contextArgs.push('-c', `${k}=${v}`);
  }

  const args = [...cdkArgs, ...contextArgs, ...(opts.extraArgs ?? [])];
  if (opts.stageConfig.awsProfile && opts.stageConfig.awsProfile !== 'inherit') {
    args.push('--profile', opts.stageConfig.awsProfile);
  }

  const env: NodeJS.ProcessEnv = { ...process.env, AWS_REGION: opts.stageConfig.region };
  if (opts.stageConfig.awsProfile && opts.stageConfig.awsProfile !== 'inherit') {
    env.AWS_PROFILE = opts.stageConfig.awsProfile;
  }

  return new Promise((resolve) => {
    const child = spawn('npx', ['cdk', ...args], {
      cwd: moduleDir,
      env,
      stdio: 'inherit',
      shell: false,
    });
    child.on('close', (code) => resolve(code === 0));
    child.on('error', () => resolve(false));
  });
}
