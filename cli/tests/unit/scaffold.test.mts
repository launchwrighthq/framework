import { resolveApps } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { catalogueRoot, loadCatalogue } from '../../src/catalogue.mts';
import { appResolveOptions } from '../../src/scaffold.mts';

describe('appResolveOptions', () => {
  it('closes an app module list over the requires of the module manifests', async () => {
    const catalogue = await loadCatalogue(await catalogueRoot());
    const project = { modules: { db: {}, rbac: {} }, apps: { api: { runtime: 'node' as const, modules: ['rbac'] } } };
    const [api] = resolveApps(project, appResolveOptions(catalogue));
    expect([api?.modules, api?.added]).toEqual([['rbac', 'db'], ['db']]);
  });

  it('keeps the Python-only module weights out of the default list of a node app', async () => {
    const catalogue = await loadCatalogue(await catalogueRoot());
    const [api] = resolveApps({ modules: { weights: {}, db: {} }, apps: { api: { runtime: 'node' } } }, appResolveOptions(catalogue));
    expect(api?.modules).toEqual(['db']);
  });
});
