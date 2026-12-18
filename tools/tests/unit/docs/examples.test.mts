import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type ExampleDocsEntry, exampleBuildList, exampleEntries, exampleFiles, exampleImages, exampleSitePath } from '../../../docs/examples.mts';
import { siteNav } from '../../../docs/site-nav.mts';

const ADMIN: ExampleDocsEntry = { name: 'admin', title: 'Admin example', kind: 'console', kit: 'react', frame: 'desktop', base: '/framework/examples/admin/' };
const CLIENT: ExampleDocsEntry = {
  name: 'client',
  title: 'Client example',
  kind: 'client',
  kit: 'solid',
  frame: 'phone',
  base: '/framework/examples/client/app/',
  platforms: ['web', 'telegram', 'pwa'],
};
const SHOP: ExampleDocsEntry = { name: 'shop', title: 'Shop example', kind: 'console', kit: 'react', frame: 'desktop', base: '/framework/examples/shop/' };

describe('exampleFiles', () => {
  it('writes the index, the sidebar and a phone frame page for each phone example only', () => {
    expect([...exampleFiles([ADMIN, CLIENT]).keys()]).toEqual(['index.md', 'sidebar.json', 'client/index.md']);
  });

  it('gives the examples pages a sidebar of the examples, with a full page load for each app', () => {
    expect(JSON.parse(exampleFiles([ADMIN, CLIENT]).get('sidebar.json') ?? '')).toEqual([
      {
        text: 'Examples',
        items: [
          { text: 'All examples', link: '/examples/' },
          { text: 'Admin example', link: '/examples/admin/', target: '_self' },
          { text: 'Client example', link: '/examples/client/', target: '_self' },
        ],
      },
    ]);
  });
  it('shows the app of a phone example in a frame with each platform', () => {
    const page = exampleFiles([CLIENT]).get('client/index.md') ?? '';
    expect(page).toContain('`/framework/examples/client/app/?platform=${platform.value}');
    expect(page).toContain('{"id":"telegram","label":"Telegram Mini App"}');
    expect(page).toContain("matchMedia('(max-width: 640px)')");
  });

  it('refuses an example base outside the examples folder of the site', () => {
    expect(() => exampleSitePath({ ...ADMIN, base: '/framework/admin/' })).toThrow(/docs\.examples\.base/);
    expect(() => exampleSitePath({ ...CLIENT, base: '/framework/examples/client/' })).toThrow(/docs\.examples\.base/);
  });
});

describe('the screenshots of the examples index', () => {
  it('copies the screenshot of each example that has one, as <name>.png', async () => {
    const root = await tmpDir();
    mkdirSync(join(root, 'examples', 'admin'), { recursive: true });
    writeFileSync(join(root, 'examples', 'admin', 'screenshot.png'), Buffer.from([1, 2, 3]));
    const images = exampleImages([ADMIN, CLIENT], `${root}/`);
    expect([...images.keys()]).toEqual(['admin.png']);
    expect([...(images.get('admin.png') ?? [])]).toEqual([1, 2, 3]);
  });

  it('shows the screenshot on the card of an example that has one, and no image on the others', () => {
    const index = exampleFiles([ADMIN, CLIENT], new Set(['admin.png'])).get('index.md') ?? '';
    expect(index).toContain('target="_self"><img src="/examples/admin.png" alt="Admin example" loading="lazy"><strong>Admin example</strong>');
    expect(index).toContain('target="_self"><strong>Client example</strong>');
    expect(index).not.toContain('/examples/client.png');
  });
});

describe('the example registry', () => {
  it('puts a new entry in the index, the navigation and the build list', () => {
    const entries = [ADMIN, CLIENT, SHOP];
    expect(exampleFiles(entries).get('index.md')).toContain('<a class="lw-example-card" href="/framework/examples/shop/" target="_self"><strong>Shop example</strong>');
    expect(siteNav(entries)[1]?.items).toContainEqual({ text: 'Shop example', link: '/examples/shop/', target: '_self' });
    expect(exampleBuildList(entries, '/dist')).toEqual([
      { name: 'admin', out: '/dist/examples/admin/', base: ADMIN.base },
      { name: 'client', out: '/dist/examples/client/app/', base: CLIENT.base },
      { name: 'shop', out: '/dist/examples/shop/', base: SHOP.base },
    ]);
  });

  it('reads the admin and client entries of the playground config', async () => {
    const entries = await exampleEntries();
    expect(entries.map((e) => [e.name, e.kind, e.kit, e.frame, e.base])).toEqual([
      ['admin', 'console', 'react', 'desktop', '/framework/examples/admin/'],
      ['client', 'client', 'solid', 'phone', '/framework/examples/client/app/'],
    ]);
  });
});
