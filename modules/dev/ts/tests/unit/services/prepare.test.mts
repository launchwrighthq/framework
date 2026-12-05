import { describe, expect, it } from 'vitest';
import { parseDevConfig } from '../../../src/index.mts';
import { selectSurfaces, withDefaults } from '../../../src/services/prepare.mts';

describe('selectSurfaces', () => {
  const dev = parseDevConfig({ dev: { surfaces: { api: { cmd: 'a' }, mail: { cmd: 'm', optional: true } } } });

  it('takes a service name in --with and --without as no surface', () => {
    expect(selectSurfaces(dev, { with: ['clickhouse', 'mail'], without: ['postgres'] }, {}, ['postgres', 'clickhouse'])).toEqual(['api', 'mail']);
  });

  it('runs no surface when --only names services alone', () => {
    expect(() => selectSurfaces(dev, { only: ['clickhouse'] }, {}, ['clickhouse'])).toThrow(expect.objectContaining({ code: 'dev.surface.none' }));
  });

  it('expands a module name to its surfaces', () => {
    const cfg = { ...dev, surfaces: { ...dev.surfaces, 'gpu.broker': { ...dev.surfaces.api!, cmd: 'b' }, 'gpu.control': { ...dev.surfaces.api!, cmd: 'c' } } };
    expect(selectSurfaces(cfg, { only: ['gpu'] }, { gpu: ['gpu.broker', 'gpu.control'] })).toEqual(['gpu.broker', 'gpu.control']);
  });
});

describe('withDefaults', () => {
  const defaults = { with: ['mail'], without: ['api'], only: ['web'], tunnel: 'none', env: 'staging' };

  it('gives a plain run every flag of dev.defaults', () => {
    expect(withDefaults({ with: [], without: [], only: [], surfaces: [] }, defaults)).toEqual({ ...defaults, surfaces: [] });
  });

  it('lets a flag of the command line replace the default of the same flag', () => {
    const given = { with: ['bot'], without: ['web'], only: ['api'], tunnel: 'ngrok', env: 'local' };
    expect(withDefaults(given, defaults)).toEqual(given);
  });

  it('drops the selection defaults for positional names, which name the exact set', () => {
    expect(withDefaults({ surfaces: ['api'] }, defaults)).toEqual({ surfaces: ['api'], tunnel: defaults.tunnel, env: defaults.env });
  });

  it('drops the selection defaults for --only and keeps a --with of the command line', () => {
    expect(withDefaults({ only: ['api'], with: ['mail'] }, defaults)).toEqual({ only: ['api'], with: ['mail'], tunnel: defaults.tunnel, env: defaults.env });
  });
});
