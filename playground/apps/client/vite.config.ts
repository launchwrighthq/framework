// The web client and its Mini App: Solid, rendered on the server from the generated entries.
// `lw build client` writes dist/client/client and dist/client/server, and the Mini App under
// dist/client/mini/. The dev server also serves the QA state page `/__states`.
// A build never has it. Behind a tunnel of `lw dev`, the dev server accepts the tunnel hosts and
// the page opens its hot update socket through the tunnel address.
import { webPreset } from '@launchwrighthq/build';
import { qaStatesPage } from '@launchwrighthq/client';
import { defineConfig } from 'vite';
import { tunnelServer } from '../vite.tunnel.ts';
import { browserNodeStubs } from './vite.node-builtins.ts';

/** The components that `/__states?c=<Component>` mounts, one per state union of the client. */
export const STATE_COMPONENTS = { NotesSummary: './src/components/notes-summary.tsx' };

export default defineConfig(
  webPreset({
    ui: 'solid',
    overrides: {
      plugins: [browserNodeStubs(), qaStatesPage({ framework: 'solid', components: STATE_COMPONENTS })],
      server: tunnelServer(process.env),
      // The Solid kit draws lucide-solid icons. Outside the Vite transform the server loads their
      // DOM build, which throws "Client-only API called on the server side".
      ssr: { noExternal: ['lucide-solid'] },
    },
  }),
);
