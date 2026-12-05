// The admin console: a React SPA. `pageDiscovery()` gives the `*.page.tsx` files of
// `src` as `virtual:lw-console-pages`, so a product page needs no list entry. The playground's
// packages sit in the node_modules of the framework repo, one folder above the playground, so the
// dev server may also serve files from there (the font files of the theme CSS).
import { fileURLToPath } from 'node:url';
import { consolePreset } from '@launchwrighthq/build';
import { pageDiscovery } from '@launchwrighthq/console/vite';
import { defineConfig, mergeConfig, searchForWorkspaceRoot } from 'vite';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));

export default defineConfig(
  mergeConfig(consolePreset({ outDir: 'dist' }), {
    plugins: [pageDiscovery()],
    server: { fs: { allow: [searchForWorkspaceRoot(process.cwd()), REPO] } },
  }),
);
