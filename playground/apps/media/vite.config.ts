// The media client template: a Solid app with no server render. `src/main.tsx` writes the page
// payload of the URL and starts the client, so the API app serves no document of this app. The
// `client` example of `lw example` builds the same pages with its demo entry in place of main.
import { webPreset } from '@launchwrighthq/build';
import { defineConfig } from 'vite';
import { browserNodeStubs } from '../client/vite.node-builtins.ts';
import { tunnelServer } from '../vite.tunnel.ts';

export default defineConfig(webPreset({ ui: 'solid', ssr: false, overrides: { plugins: [browserNodeStubs()], server: tunnelServer(process.env) } }));
