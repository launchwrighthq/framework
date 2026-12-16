import { describe, expect, it } from 'vitest';
import { LocalStateDriver } from '../../../../src/drivers/tfstate/local.mts';

const ref = { project: 'acme', environment: 'staging', root: 'data' };

describe('LocalStateDriver', () => {
  it('keeps the state under .lw/tfstate of the project root', () => {
    const d = new LocalStateDriver({}, { projectRoot: '/work/acme' });
    expect(d.block(ref)).toEqual({ kind: 'backend', type: 'local', settings: { path: '/work/acme/.lw/tfstate/staging/data.tfstate' } });
    expect(d.lock()).toBe('file');
  });

  it('fills the environment and the root into a path setting', () => {
    const d = new LocalStateDriver({ path: 'state/<environment>-<root>.tfstate' }, { projectRoot: '/work/acme' });
    expect(d.block(ref).settings).toEqual({ path: '/work/acme/state/staging-data.tfstate' });
  });

  it('inserts the root before the extension of a path without root when two roots share the state table', () => {
    const d = new LocalStateDriver({ path: 'state/<environment>.tfstate' }, { projectRoot: '/work/acme', rootCount: 2 });
    expect([d.path(ref), d.path({ ...ref, root: 'app' })]).toEqual(['/work/acme/state/staging/data.tfstate', '/work/acme/state/staging/app.tfstate']);
  });

  it('keeps a path with the root placeholder when two roots share the state table', () => {
    const d = new LocalStateDriver({ path: 'state/<environment>-<root>.tfstate' }, { projectRoot: '/work/acme', rootCount: 2 });
    expect(d.path(ref)).toBe('/work/acme/state/staging-data.tfstate');
  });

  it('keeps a path without the root placeholder for a lone root', () => {
    const d = new LocalStateDriver({ path: 'state/shared.tfstate' }, { projectRoot: '/work/acme' });
    expect(d.path(ref)).toBe('/work/acme/state/shared.tfstate');
  });

  it('warns on each plan that no other runner sees the file', () => {
    const d = new LocalStateDriver({}, { projectRoot: '/work/acme' });
    expect(d.warnings(ref)).toEqual(['state data: local file on this machine, no other runner sees it']);
  });

  it('refuses a project root that is not absolute', () => {
    expect(() => new LocalStateDriver({}, { projectRoot: 'acme' })).toThrow(expect.objectContaining({ code: 'deploy.state.config' }));
  });
});
