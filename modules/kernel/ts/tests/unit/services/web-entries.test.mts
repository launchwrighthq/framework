import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLIENT_ENTRY_URL, folderRendersDocuments, ownModuleScript, rendersDocuments, usesGeneratedEntries } from '../../../src/services/web-entries.mts';
import { tmpDir } from '../../../src/testing/index.mts';

const OFF = { enabled: false, stream: true };
const ON = { enabled: true, stream: true };
const OWN = '<html><body><div id="app"></div><script type="module" src="/src/main.tsx"></script></body></html>';
const MARKERS = '<html><head><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>';

/** A project root with web app folders: `client` on the generated entries, `console` with its own module script. */
async function project(): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, 'apps/client'), { recursive: true });
  await writeFile(join(root, 'apps/client/index.html'), MARKERS);
  await mkdir(join(root, 'apps/console'), { recursive: true });
  await writeFile(join(root, 'apps/console/index.html'), OWN);
  return root;
}

describe('ownModuleScript', () => {
  it('finds a module script with a path in the app', () => {
    expect(ownModuleScript(OWN)).toBe(true);
    expect(ownModuleScript(`<script src='./entry.js' type=module></script>`)).toBe(true);
  });

  it('ignores the generated entry, other origins, classic scripts and comments', () => {
    expect(ownModuleScript(MARKERS)).toBe(false);
    expect(ownModuleScript(`<script type="module" src="${CLIENT_ENTRY_URL}"></script>`)).toBe(false);
    expect(ownModuleScript('<script type="module" src="https://cdn.example/x.js"></script><script type="module" src="//cdn.example/y.js"></script>')).toBe(false);
    expect(ownModuleScript('<script src="/legacy.js"></script><script type="module">import "/inline.js";</script>')).toBe(false);
    expect(ownModuleScript('<!-- <script type="module" src="/src/main.tsx"></script> -->')).toBe(false);
  });
});

describe('usesGeneratedEntries', () => {
  it('takes an app with no index.html or no own module script as on the generated entries', async () => {
    const root = await project();
    await mkdir(join(root, 'apps/shop'));
    expect(usesGeneratedEntries(join(root, 'apps/client'))).toBe(true);
    expect(usesGeneratedEntries(join(root, 'apps/shop'))).toBe(true);
  });

  it('takes an app with its own module script or no folder as on own entries', async () => {
    const root = await project();
    expect(usesGeneratedEntries(join(root, 'apps/console'))).toBe(false);
    expect(usesGeneratedEntries(join(root, 'apps/missing'))).toBe(false);
  });
});

describe('rendersDocuments', () => {
  it('renders the documents of an app with SSR on, or off on the generated entries', async () => {
    const root = await project();
    expect(rendersDocuments(root, { path: 'apps/console' }, ON)).toBe(true);
    expect(rendersDocuments(root, { path: 'apps/console' }, undefined)).toBe(true);
    expect(rendersDocuments(root, { path: 'apps/client' }, OFF)).toBe(true);
  });

  it('leaves the documents of an app with SSR off and own entries to the browser', async () => {
    expect(rendersDocuments(await project(), { path: 'apps/console' }, OFF)).toBe(false);
  });
});

describe('folderRendersDocuments', () => {
  it('takes the same decision from a folder that the caller reads', () => {
    expect(folderRendersDocuments({ exists: true, indexHtml: OWN }, ON)).toBe(true);
    expect(folderRendersDocuments({ exists: true, indexHtml: MARKERS }, OFF)).toBe(true);
    expect(folderRendersDocuments({ exists: true, indexHtml: undefined }, OFF)).toBe(true);
    expect(folderRendersDocuments({ exists: true, indexHtml: OWN }, OFF)).toBe(false);
    expect(folderRendersDocuments({ exists: false, indexHtml: undefined }, OFF)).toBe(false);
  });
});
