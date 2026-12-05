import { describe, expect, it } from 'vitest';
import { appsContractDifference, appsContractText, resolveApps } from '../../../src/index.mts';

const APPS = resolveApps({ modules: { queue: {} }, apps: { worker: { runtime: 'python', modules: ['queue'] } } });

describe('appsContractText', () => {
  it('gives two-space JSON with a final newline', () => {
    const text = appsContractText(APPS);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.split('\n')[1]).toBe('  "apps": {');
  });
});

describe('appsContractDifference', () => {
  it('finds no difference in the text of the same apps', () => {
    expect(appsContractDifference(appsContractText(APPS), APPS)).toBeUndefined();
  });

  it('names a text that is not JSON', () => {
    expect(appsContractDifference('{ not json', APPS)).toBe('contracts/apps.json is not valid JSON');
  });

  it('names the first differing path and a change of layout only', () => {
    const other = resolveApps({ modules: { queue: {} }, apps: { worker: { runtime: 'python', modules: [] } } });
    expect(appsContractDifference(appsContractText(other), APPS)).toBe('contracts/apps.json differs at apps.worker.modules');
    expect(appsContractDifference(JSON.stringify(JSON.parse(appsContractText(APPS))), APPS)).toBe('contracts/apps.json differs in layout');
  });
});

describe('appsContractText with environments', () => {
  const SECTIONS = { observe: { logs: { levels: { httpx: 'warn' } } } };
  const ENVIRONMENTS = { production: { observe: { logs: { default: 'victorialogs' } } } };

  it('writes the overlays beside the sections', () => {
    expect(JSON.parse(appsContractText(APPS, SECTIONS, ENVIRONMENTS))).toMatchObject({ sections: SECTIONS, environments: ENVIRONMENTS });
    expect(JSON.parse(appsContractText(APPS, SECTIONS))).not.toHaveProperty('environments');
  });

  it('names the first differing path of the overlays', () => {
    const text = appsContractText(APPS, SECTIONS, ENVIRONMENTS);
    expect(appsContractDifference(text, APPS, SECTIONS, ENVIRONMENTS)).toBeUndefined();
    expect(appsContractDifference(text, APPS, SECTIONS, { production: { observe: { logs: { default: 'log' } } } })).toBe('contracts/apps.json differs at environments.production.observe.logs.default');
    expect(appsContractDifference(text, APPS, SECTIONS)).toBe('contracts/apps.json differs at environments');
  });
});
