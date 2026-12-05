import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDevSsr, type DevSsr } from '../../../src/index.mts';
import { copyFixture, fixtureConfig } from '../../support/build.mts';

interface StubRenderer {
  render(name: string): Promise<string>;
}

const open: DevSsr[] = [];
const servers: Server[] = [];

async function devSsr(): Promise<{ dev: DevSsr; root: string }> {
  const root = await copyFixture('ssr-solid');
  const dev = await createDevSsr({ root, config: fixtureConfig({ scopes: [root] }) });
  open.push(dev);
  return { dev, root };
}

async function render(dev: DevSsr, page: string): Promise<string> {
  const entry = await dev.loadServerEntry();
  return (entry.createRenderer({}) as StubRenderer).render(page);
}

/** Tells the dev server that `file` changed. The test does not wait for the file watcher to start. */
function changed(dev: DevSsr, event: 'change' | 'add', file: string): void {
  dev.server.watcher.emit(event, file);
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))));
  await Promise.all(open.splice(0).map((d) => d.close()));
});

describe('createDevSsr', () => {
  it('renders a page from the generated server entry', async () => {
    const { dev } = await devSsr();
    expect((await dev.loadServerEntry()).library).toBe('solid');
    expect(await render(dev, 'home')).toMatch(/^<main[^>]*><h1[^>]*>solid home<\/h1><\/main>$/);
  });

  it('renders an edited page on the next load with no restart', async () => {
    const { dev, root } = await devSsr();
    expect(await render(dev, 'home')).toContain('solid home');
    const file = join(root, 'src/pages/home.page.tsx');
    await writeFile(file, 'export default function Home() {\n  return <h1>edited home</h1>;\n}\n');
    changed(dev, 'change', file);
    await vi.waitFor(async () => expect(await render(dev, 'home')).toContain('edited home'));
  });

  it('adds a new page file to the page map with no restart', async () => {
    const { dev, root } = await devSsr();
    expect(Object.keys((await dev.loadServerEntry()).pages as object)).toEqual(['about', 'auth/sign-in', 'home']);
    const file = join(root, 'src/pages/news.page.tsx');
    await writeFile(file, 'export default function News() {\n  return <p>news</p>;\n}\n');
    changed(dev, 'add', file);
    await vi.waitFor(async () => expect(Object.keys((await dev.loadServerEntry()).pages as object)).toEqual(['about', 'auth/sign-in', 'home', 'news']));
  });

  it('gives the template of index.html with the client entry script', async () => {
    const { dev } = await devSsr();
    const html = await dev.template('/');
    expect(html).toContain('<meta name="lw-fixture" content="ssr-solid" />');
    expect(html).toContain('<!--ssr-head-->');
    expect(html).toContain('<!--ssr-body-->');
    expect(html).toContain('<!--ssr-scripts--><script type="module" src="/@lw/client-entry"></script>');
  });

  it('serves the client entry module through the middleware', async () => {
    const { dev } = await devSsr();
    const server = createServer((req, res) =>
      dev.middleware(req, res, () => {
        res.statusCode = 404;
        res.end();
      }),
    );
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/@lw/client-entry`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('javascript');
    expect(await res.text()).toContain('startClient');
  });
});
