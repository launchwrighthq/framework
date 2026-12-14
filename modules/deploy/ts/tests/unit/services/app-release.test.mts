import { describe, expect, it } from 'vitest';
import { releaseImages } from '../../../src/index.mts';

const digest = (c: string): string => `sha256:${c.repeat(64)}`;
const ref = (app: string, tag: string, c: string) => ({ image: `ghcr.io/acme/apps/${app}:${tag}`, digest: digest(c) });
const entry = { app: 'admin', apps: ['admin', 'processing'] };
const both = { admin: ref('admin', '1842-a1b2c3d', '1'), processing: ref('processing', '1842-a1b2c3d', '2') };

describe('releaseImages', () => {
  it('gives one release id to the image of each app and takes the primary image from the target app', () => {
    expect(releaseImages('production', entry, { apps: both })).toEqual({ id: '1842-a1b2c3d', ...both.admin, primary: 'admin', apps: both });
  });

  it('takes the first app as primary when the target app is not deployed', () => {
    expect(releaseImages('production', { app: 'api', apps: ['processing', 'admin'] }, { apps: both })).toMatchObject({ primary: 'processing', ...both.processing });
  });

  it('refuses app images that name two release ids unless an id is given', () => {
    const apps = { ...both, processing: ref('processing', '1843-b2c3d4e', '2') };
    expect(() => releaseImages('production', entry, { apps })).toThrow(expect.objectContaining({ code: 'deploy.release.id', context: { target: 'production', ids: ['1842-a1b2c3d', '1843-b2c3d4e'] } }));
    expect(releaseImages('production', entry, { apps, id: 'r9' }).id).toBe('r9');
  });

  it('refuses a missing app image and an app that the target does not deploy', () => {
    expect(() => releaseImages('production', entry, { apps: { admin: both.admin } })).toThrow(expect.objectContaining({ code: 'deploy.release.apps', context: { target: 'production', missing: ['processing'] } }));
    expect(() => releaseImages('production', entry, { apps: { ...both, api: ref('api', '1842-a1b2c3d', '3') } })).toThrow(
      expect.objectContaining({ code: 'deploy.release.apps', context: { target: 'production', extra: ['api'] } }),
    );
  });

  it('takes image and digest for a target with one app, and refuses them for two apps', () => {
    expect(releaseImages('production', { app: 'api', apps: ['admin'] }, both.admin).apps).toEqual({ admin: both.admin });
    expect(() => releaseImages('production', entry, both.admin)).toThrow(expect.objectContaining({ code: 'deploy.release.apps', message: expect.stringContaining('--app-image') }));
  });

  it('keeps one image for a target without apps and refuses app images of other apps there', () => {
    expect(releaseImages('production', { app: 'api' }, both.admin)).toEqual({ id: '1842-a1b2c3d', ...both.admin });
    expect(() => releaseImages('production', { app: 'api' }, { apps: both })).toThrow(expect.objectContaining({ code: 'deploy.release.apps' }));
    expect(() => releaseImages('production', { app: 'api' }, { apps: { admin: both.admin } })).toThrow(expect.objectContaining({ code: 'deploy.release.apps' }));
  });

  it('takes the one app image of its app for a target without apps, as deploy.yml passes it', () => {
    expect(releaseImages('production', { app: 'admin' }, { apps: { admin: both.admin } })).toEqual({ id: '1842-a1b2c3d', ...both.admin });
  });

  it('carries the extra images of a target in apps beside its app images, under the id of its apps', () => {
    const console = ref('console', 'in-aaaaaaaaaaaa', '4');
    const images = releaseImages('production', { ...entry, images: ['console'] }, { apps: { ...both, console }, id: 'r1' });
    expect(images).toMatchObject({ id: 'r1', primary: 'admin', apps: { ...both, console } });
    expect(releaseImages('production', { ...entry, images: ['console'] }, { apps: { ...both, console } }).id).toBe('1842-a1b2c3d');
  });

  it('refuses a missing extra image and an extra image that the target does not list', () => {
    expect(() => releaseImages('production', { ...entry, images: ['console'] }, { apps: both })).toThrow(expect.objectContaining({ code: 'deploy.release.apps', context: { target: 'production', missing: ['console'] } }));
    expect(() => releaseImages('production', entry, { apps: { ...both, console: ref('console', 'in-aaaaaaaaaaaa', '4') } })).toThrow(expect.objectContaining({ context: { target: 'production', extra: ['console'] } }));
  });
});
