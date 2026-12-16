// The example adapter of kind `client` for `lw example record` and `lw example build` of the
// `build` module: the routes that the recorder visits, and the client-only Vite config of the demo build.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { type ClientExampleEntry, exampleClientRoutes, recorderPaths } from './routes.mts';
import { type DemoConfigContext, type DemoViteConfig, demoViteConfig } from './vite-config.mts';

/** The adapter shape that `build` asks of an app kind. */
export interface ClientExampleAdapter {
  kind: 'client';
  routes(ctx: { root: string; entry: ClientExampleEntry }): Promise<string[]>;
  viteConfig(ctx: DemoConfigContext): Promise<DemoViteConfig>;
}

/** Throws `client.example.kit` for a kit with no demo entry. */
function checkKit(entry: ClientExampleEntry): void {
  if (entry.kit === 'solid' || entry.kit === 'react') return;
  throw new LaunchwrightError('client.example.kit', `Example ${entry.name} names kit ${String(entry.kit)}; a client example renders solid or react.`, { context: { name: entry.name } });
}

export const clientExampleAdapter: ClientExampleAdapter = {
  kind: 'client',
  async routes({ root, entry }) {
    checkKit(entry);
    return recorderPaths(await exampleClientRoutes(root, entry), entry);
  },
  async viteConfig(ctx) {
    checkKit(ctx.entry);
    return demoViteConfig(ctx);
  },
};
