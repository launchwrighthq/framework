import { describe, expect, it } from 'vitest';
import { CELL_BASE, cellEntry, cellHtml, cellServerConfig, kitOf } from '../../../../src/ui/services/mount.mts';

const VARIANT = '/repo/lab/pricing/variants/a.tsx';
const FIXTURES = '/repo/lab/pricing/fixtures.mts';

describe('cellEntry', () => {
  it('imports the variant and the fixtures by their fs URLs', () => {
    const text = cellEntry({ variantFile: VARIANT, fixturesFile: FIXTURES, kit: 'solid' });
    expect(text).toContain(`import * as variant from "/@fs${VARIANT}";`);
    expect(text).toContain(`import * as fixtures from "/@fs${FIXTURES}";`);
    expect(text).toContain("import * as client from '@launchwrighthq/client';");
  });

  it('gives empty fixtures to an experiment without fixtures.mts', () => {
    expect(cellEntry({ variantFile: VARIANT, kit: 'solid' })).toContain('const fixtures = {};');
  });

  it('renders with solid-js/web for a Solid project', () => {
    const text = cellEntry({ variantFile: VARIANT, kit: 'solid' });
    expect(text).toContain("import { render } from 'solid-js/web';");
    expect(text).not.toContain('react-dom');
  });

  it('renders with react-dom createRoot for a React project', () => {
    const text = cellEntry({ variantFile: VARIANT, kit: 'react' });
    expect(text).toContain("import { createRoot } from 'react-dom/client';");
    expect(text).not.toContain('solid-js');
  });

  it('starts the frame runtime with the query of the page', () => {
    const text = cellEntry({ variantFile: VARIANT, kit: 'react' });
    expect(text).toMatch(/import \{ startCell \} from "\/@fs\/.+\/ui\/services\/cell\.mts";/);
    expect(text).toContain('void startCell({ client, variant, fixtures, mount, search: location.search });');
  });
});

describe('cellHtml', () => {
  it('loads the virtual entry of the slug and the variant', () => {
    expect(cellHtml('pricing', 'a')).toContain('<script type="module" src="/@id/__x00__virtual:lab-cell/pricing/a"></script>');
    expect(CELL_BASE).toBe('/lab/cell/');
  });
});

describe('kitOf', () => {
  it('finds Solid from the plugin of vite-plugin-solid', () => {
    expect(kitOf(['vite:css', 'solid', 'launchwright:lab-cell'])).toBe('solid');
  });

  it('falls back to React without a Solid plugin', () => {
    expect(kitOf(['vite:css', 'vite:react-babel'])).toBe('react');
  });
});

describe('cellServerConfig', () => {
  it('maps the Node global to globalThis in a frame', () => {
    // `@hono/node-server`, which the client root reaches through `http`, reads `global` at load.
    expect(cellServerConfig('/repo', '/repo/apps/client/vite.config.ts').define).toEqual({ global: 'globalThis' });
  });

  it('serves the frames under the frame base from the client folder', () => {
    expect(cellServerConfig('/repo', '/repo/apps/client/vite.config.ts')).toMatchObject({ root: '/repo/apps/client', base: CELL_BASE, cacheDir: '/repo/node_modules/.vite/lab-cell' });
  });
});
