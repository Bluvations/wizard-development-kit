import * as fs from 'fs';
import * as path from 'path';
import { CoreConfig, StageConfig } from '../../lib/context';

export interface WdkProject {
  dir: string;
  wdkDir: string;
  core: CoreConfig;
}

/** Locate the project root (dir containing wdk/core.json), walking up from cwd. */
export function findProject(from: string = process.cwd()): WdkProject | undefined {
  let dir = path.resolve(from);
  while (true) {
    const corePath = path.join(dir, 'wdk', 'core.json');
    if (fs.existsSync(corePath)) {
      return {
        dir,
        wdkDir: path.join(dir, 'wdk'),
        core: JSON.parse(fs.readFileSync(corePath, 'utf-8')),
      };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export function requireProject(): WdkProject {
  const project = findProject();
  if (!project) {
    console.log('❌ No WDK project found. Run "conjure init" first.');
    process.exit(1);
  }
  return project;
}

export function loadStageConfig(project: WdkProject, stage: string): StageConfig | undefined {
  const file = path.join(project.wdkDir, `${stage}.json`);
  if (!fs.existsSync(file)) return undefined;
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

export interface ModuleConfig {
  moduleName: string;
  description?: string;
  createdAt?: string;
  createdBy?: string;
  requiredInputs?: string[];
  outputs?: Array<{ propertyName: string; value: string; type: string }>;
  /** Guided setup v2 (see lib/setup-types SetupSpec). */
  setup?: import('../../lib/setup-types').SetupSpec;
  /** Legacy flat question list — normalized to a single step. */
  setupQuestions?: Array<{
    propertyName: string;
    message: string;
    type: 'string' | 'number' | 'boolean' | 'json';
    default?: unknown;
    choices?: Array<{ name: string; value: unknown }>;
  }>;
}

export interface DiscoveredModule {
  name: string;
  dir: string;
  config: ModuleConfig;
}

/** Modules = project subdirectories containing module-config.json. */
export function discoverModules(projectDir: string): DiscoveredModule[] {
  const out: DiscoveredModule[] = [];
  for (const entry of fs.readdirSync(projectDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'wdk' || entry.name.startsWith('.')) continue;
    const configPath = path.join(projectDir, entry.name, 'module-config.json');
    if (!fs.existsSync(configPath)) continue;
    try {
      out.push({
        name: entry.name,
        dir: path.join(projectDir, entry.name),
        config: JSON.parse(fs.readFileSync(configPath, 'utf-8')),
      });
    } catch {
      // unreadable config — skip
    }
  }
  return out;
}

/**
 * Order modules by their requiredInputs dependencies.
 * `<module>.<prop>` depends on that module; `<module>.setup.<prop>` also maps
 * to that module; `foundation.*` refers to the stage foundation (not a module).
 * Throws on cycles with a readable error.
 */
export function dependencyOrder(modules: DiscoveredModule[]): DiscoveredModule[] {
  const names = new Set(modules.map((m) => m.name));
  const deps = new Map<string, Set<string>>();
  for (const m of modules) {
    const d = new Set<string>();
    for (const input of m.config.requiredInputs ?? []) {
      const lastDot = input.lastIndexOf('.');
      if (lastDot <= 0) continue;
      const stackName = input.slice(0, lastDot);
      const depName = stackName.endsWith('.setup') ? stackName.slice(0, -'.setup'.length) : stackName;
      if (depName !== 'foundation' && names.has(depName) && depName !== m.name) {
        d.add(depName);
      }
    }
    deps.set(m.name, d);
  }

  const ordered: DiscoveredModule[] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (name: string, chain: string[]) => {
    if (done.has(name)) return;
    if (visiting.has(name)) {
      throw new Error(`Dependency cycle detected: ${[...chain, name].join(' -> ')}`);
    }
    visiting.add(name);
    for (const dep of deps.get(name) ?? []) {
      visit(dep, [...chain, name]);
    }
    visiting.delete(name);
    done.add(name);
    ordered.push(modules.find((m) => m.name === name)!);
  };
  for (const m of modules) visit(m.name, []);
  return ordered;
}
