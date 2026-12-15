import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { SetupHook } from '../../../lib/setup-types';

// TypeScript compiles `import()` to `require()` under CommonJS, which can't load ESM (.mjs) hooks.
// Calling import through Function keeps a native dynamic import in the compiled output.
const nativeImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<Record<string, unknown>>;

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
  const url = pathToFileURL(file).href;
  // Fall back to a plain import() where the Function form is unavailable (e.g. inside test runners).
  const mod = await nativeImport(url).catch(() => import(url) as Promise<Record<string, unknown>>);
  const hook: SetupHook = {};
  for (const key of ['beforeStep', 'validate', 'afterSetup'] as const) {
    if (typeof mod[key] === 'function') {
      (hook as Record<string, unknown>)[key] = mod[key];
    }
  }
  return hook;
}
