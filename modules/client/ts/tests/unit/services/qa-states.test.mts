// The dev state page plugin: `/__states` on the Vite dev server only, with
// the page marker, the entry module of the registry and the runtime. The plugin and its browser
// files come from the QA library; the `qa` entry of the client re-exports the plugin.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { QA_DEV_MARKER } from '../../../src/index.mts';
import { QA_STATES_ATTRIBUTE, QA_STATES_PATH, qaStatesPage, type QaStatesOptions } from '../../../src/services/qa-states.mts';
import { type DevServer, send, startDevServer } from '../../support/dev-server.mts';

const app = join(dirname(fileURLToPath(import.meta.url)), '../../support/qa-app');
/** The `dist/` folder of the library: the plugin is `states-host.js`, its browser files sit in `states-host/`. */
const LIBRARY_DIST = dirname(createRequire(import.meta.url).resolve('@launchwrighthq/qa-engine/states-host'));
const REACT: QaStatesOptions = { framework: 'react', components: { Badge: './Badge.mts' }, wrapper: './Providers.mts' };
const ENTRY_URL = '/@id/__x00__virtual:lw-qa-states';

let dev: DevServer | undefined;
afterEach(async () => {
  await dev?.close();
  dev = undefined;
});

async function devServer(opts: QaStatesOptions, base = '/'): Promise<DevServer> {
  dev = await startDevServer({ root: app, base, plugins: [qaStatesPage(opts)] });
  return dev;
}

/** A project plugin whose HTML hook marks every page it rewrites. */
const projectHook: Plugin = {
  name: 'project-banner',
  transformIndexHtml: (html) => html.replace('</head>', '<meta name="project-banner" content="on"></head>'),
};

describe('qaStatesPage', () => {
  it('is a serve-only Vite plugin and needs a component', () => {
    expect(qaStatesPage(REACT).apply).toBe('serve');
    expect(() => qaStatesPage({ framework: 'solid', components: {} })).toThrow(expect.objectContaining({ code: 'client.qa.states.components' }));
  });

  it('serves the page with the marker, run through the dev HTML transforms', async () => {
    const { origin } = await devServer(REACT);
    const res = await send(`${origin}${QA_STATES_PATH}?c=Badge&props=${encodeURIComponent('{"state":"locked"}')}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toContain(`<main id="lw-qa-states" ${QA_STATES_ATTRIBUTE}="${QA_DEV_MARKER}" aria-busy="true">`);
    expect(res.body).toContain(`src="${ENTRY_URL}"`);
    expect(res.body).toContain('/@vite/client');
  });

  it('serves an entry module that imports the runtime, the React mount, the providers and the registry', async () => {
    const { origin, vite } = await devServer(REACT);
    const entry = (await send(`${origin}${ENTRY_URL}`)).body;
    expect(entry).toContain(QA_DEV_MARKER);
    expect(entry).toContain('states-host/page.js');
    expect(entry).toContain('states-host/react.js');
    // Vite rewrites the /@fs URLs of files under the root to root URLs.
    expect(entry).toContain('import wrapper from "/Providers.mts";');
    expect(entry).toContain('"Badge": () => import("/Badge.mts"),');
    const runtime = await vite.transformRequest(`/@fs${join(LIBRARY_DIST, 'states-host', 'page.js')}`);
    expect(runtime?.code).toContain('startStatesPage');
  });

  it('imports the Solid mount for a Solid project, and no wrapper when none is given', async () => {
    const { origin } = await devServer({ framework: 'solid', components: { Badge: './Badge.mts' } });
    const entry = (await send(`${origin}${ENTRY_URL}`)).body;
    expect(entry).toContain('states-host/solid.js');
    expect(entry).not.toContain('states-host/react.js');
    expect(entry).toContain('const wrapper = undefined;');
  });

  it('serves the page under the Vite base, and only on GET', async () => {
    const { origin } = await devServer(REACT, '/app/');
    const page = await send(`${origin}/app${QA_STATES_PATH}?c=Badge`);
    expect(page.status).toBe(200);
    expect(page.body).toContain(`src="/app${ENTRY_URL}"`);
    expect((await send(`${origin}/app${QA_STATES_PATH}`, 'POST')).status).toBe(404);
  });

  it('leaves a project HTML hook off the page by default', async () => {
    dev = await startDevServer({ root: app, plugins: [projectHook, qaStatesPage(REACT)] });
    expect((await send(`${dev.origin}${QA_STATES_PATH}?c=Badge`)).body).not.toContain('project-banner');
  });

  it('runs a project HTML hook on the page with htmlTransforms all', async () => {
    dev = await startDevServer({ root: app, plugins: [projectHook, qaStatesPage({ ...REACT, htmlTransforms: 'all' })] });
    expect((await send(`${dev.origin}${QA_STATES_PATH}?c=Badge`)).body).toContain('<meta name="project-banner" content="on">');
  });
});
