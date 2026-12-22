// The admin console: a React SPA. `pageDiscovery()` gives the `*.page.tsx` files of
// `src` as `virtual:lw-console-pages`, so a product page needs no list entry. The playground's
// packages sit in the node_modules of the framework repo, one folder above the playground, so the
// dev server may also serve files from there (the font files of the theme CSS). Behind a tunnel
// of `lw dev`, the dev server accepts the tunnel hosts and the page opens its hot update socket
// through the tunnel address. `consoleLoader()` puts the loading screen into index.html with the
// brand of the console kind. `spendImportAssets()` serves the OCR files of the partner spend
// import from the console origin.
import { fileURLToPath } from 'node:url';
import { consolePreset } from '@launchwrighthq/build';
import { consoleLoader, pageDiscovery } from '@launchwrighthq/console/vite';
import { spendImportAssets } from '@launchwrighthq/partners/vite';
import { defineConfig, mergeConfig, searchForWorkspaceRoot } from 'vite';
import { tunnelServer } from '../vite.tunnel.ts';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));

export default defineConfig(
  mergeConfig(consolePreset({ outDir: 'dist' }), {
    plugins: [pageDiscovery(), consoleLoader({ brand: 'Playground', kindBrands: { partner: 'Playground partners' } }), spendImportAssets()],
    server: { fs: { allow: [searchForWorkspaceRoot(process.cwd()), REPO] }, ...tunnelServer(process.env) },
  }),
);
