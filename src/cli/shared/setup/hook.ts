import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { SetupHook } from '../../../lib/setup-types';

/**
 * Load a module's optional ESM setup hook (e.g. setup/hook.mjs) via
 * dynamic import. Returns undefined when no hook is declared; throws when
 * the declared file is missing or fails to load.
 */
export async function loadSetupHook(
  moduleDir: string,
  hookPath: string | undefined
): Promise<SetupHook | undefined> {
  if (!hookPath) return undefined;
  const file = path.resolve(moduleDir, hookPath);
  if (!fs.existsSync(file)) {
    throw new Error(`Setup hook declared but not found: ${hookPath}`);
  }
  const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  const hook: SetupHook = {};
  for (const key of ['beforeStep', 'validate', 'afterSetup'] as const) {
    if (typeof mod[key] === 'function') {
      (hook as Record<string, unknown>)[key] = mod[key];
    }
  }
  return hook;
}
