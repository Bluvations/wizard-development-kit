import { describe, it, expect } from 'vitest';
import { dependencyOrder, DiscoveredModule } from '../src/cli/shared/project';

const mod = (name: string, requiredInputs: string[] = []): DiscoveredModule => ({
  name,
  dir: `/proj/${name}`,
  config: { moduleName: name, requiredInputs },
});

describe('dependencyOrder', () => {
  it('orders modules so dependencies come first', () => {
    const ordered = dependencyOrder([
      mod('api', ['database.TableName', 'foundation.EncryptionKeyArn']),
      mod('database'),
      mod('web', ['api.Url']),
    ]);
    expect(ordered.map((m) => m.name)).toEqual(['database', 'api', 'web']);
  });

  it('treats <module>.setup.<prop> as a dependency on that module', () => {
    const ordered = dependencyOrder([
      mod('consumer', ['configmod.setup.endpoint']),
      mod('configmod'),
    ]);
    expect(ordered.map((m) => m.name)).toEqual(['configmod', 'consumer']);
  });

  it('ignores foundation.* inputs', () => {
    const ordered = dependencyOrder([mod('a', ['foundation.ConfigTableName'])]);
    expect(ordered.map((m) => m.name)).toEqual(['a']);
  });

  it('detects cycles with a readable error', () => {
    expect(() =>
      dependencyOrder([mod('a', ['b.X']), mod('b', ['a.Y'])])
    ).toThrow(/cycle/i);
  });
});
