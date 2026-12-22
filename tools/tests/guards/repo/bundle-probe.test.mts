// The bundle guard of tools/repo/bundle-probe.mts: each app with one Button stays free of the other
// components, their CSS and the heavy dependencies, and inside its budget. The planted apps prove
// that the guard refuses each of them.
import { describe, expect, it } from 'vitest';
import { buildProbe, contentFindings, HEAVY, type Probe, PROBES, readBudget, sizeFindings } from '../../../repo/bundle-probe.mts';
import { ROOT } from '../../../repo/framework-config.mts';

function probeOf(name: string): Probe {
  const probe = PROBES.find((p) => p.name === name);
  if (probe === undefined) throw new Error(`no probe ${name}`);
  return probe;
}

/** The findings of the planted app `folder` under the rules of the clean app `name`. */
async function planted(folder: string, name: string): Promise<string> {
  const probe = probeOf(name);
  return contentFindings(ROOT, probe, await buildProbe(ROOT, `planted/${folder}`, probe.kit)).join('\n');
}

describe('bundle probe', () => {
  it.each(PROBES.map((probe) => [probe.name, probe] as const))('%s holds its own component only and stays inside the budget', async (name, probe) => {
    const output = await buildProbe(ROOT, name, probe.kit);
    expect(output.files.some((file) => file.endsWith(`/modules/ui/ts/src/${probe.kit}/services/controls.tsx`))).toBe(true);
    expect(output.css).toContain('.lw-button');
    expect([...contentFindings(ROOT, probe, output), ...sizeFindings(name, output.size, readBudget(ROOT))]).toEqual([]);
  });

  it('refuses a second component and its CSS', async () => {
    const found = await planted('solid-dialog', 'solid');
    expect(found).toContain('modules/ui/ts/src/solid/services/overlays.tsx');
    expect(found).toMatch(/the CSS holds the classes of other components: .*lw-dialog/);
  });

  it('refuses the QR code and its dependency', async () => {
    const found = await planted('react-qr', 'react');
    expect(found).toContain('the bundle holds qrcode-generator');
    expect(found).toContain('modules/ui/ts/src/react/services/qr.tsx');
  });

  it('refuses a chart in the console and recharts', async () => {
    const found = await planted('console-chart', 'console');
    expect(found).toContain('the bundle holds recharts');
    expect(found).toContain('modules/console/ts/src/react/services/chart-stacked-bars.tsx');
  });

  it('names each heavy dependency', () => {
    const files = HEAVY.map((name) => `/repo/node_modules/.pnpm/x/node_modules/${name}/index.js`);
    const found = contentFindings(ROOT, probeOf('react'), { files, css: '', size: { js: 0, css: 0 } });
    expect(found).toHaveLength(HEAVY.length);
  });
});

describe('bundle budget', () => {
  const budget = { page: { js: 1000, css: 200 } };

  it('passes a growth of 5 percent and a smaller bundle', () => {
    expect(sizeFindings('page', { js: 1050, css: 100 }, budget)).toEqual([]);
  });

  it('refuses a growth of 6 percent and names both sizes', () => {
    expect(sizeFindings('page', { js: 1060, css: 212 }, budget)).toEqual([
      expect.stringContaining('page: js is 1060 bytes gzip, 6.0 percent over the budget of 1000'),
      expect.stringContaining('page: css is 212 bytes gzip, 6.0 percent over the budget of 200'),
    ]);
  });

  it('refuses an app with no budget', () => {
    expect(sizeFindings('other', { js: 1, css: 1 }, budget)[0]).toContain('has no entry');
  });
});
