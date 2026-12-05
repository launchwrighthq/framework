import { describe, expect, it } from 'vitest';
import { buildHonoApp, pageRoutesOf, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

const table = routes((r) => {
  r.group({ name: 'public', locales: 'prefix', app: 'client' }, (g) => {
    g.page('/', 'home');
    g.group({ name: 'inbox', ssr: false }, (c) => c.page('/inbox', 'inbox'));
  });
  r.get('/api/ping', () => 'pong');
});

describe('pageRoutesOf', () => {
  it('lists the page routes that buildHonoApp got with no page renderer bound', async () => {
    const app = await bootApp();
    buildHonoApp(app, [table]);
    expect(pageRoutesOf(app)).toEqual([
      { path: '/', page: 'home', app: 'client', locales: 'prefix', groups: ['public'] },
      { path: '/inbox', page: 'inbox', app: 'client', locales: 'prefix', ssr: false, groups: ['public', 'inbox'] },
    ]);
  });

  it('gives no routes before buildHonoApp ran', async () => {
    expect(pageRoutesOf(await bootApp())).toEqual([]);
  });
});
