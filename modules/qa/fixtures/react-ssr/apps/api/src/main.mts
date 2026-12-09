// The node app of the React fixture: http and client, one route table of page routes. The client
// provider binds the page renderer from the built bundle in `dist/web/` at boot.
import { clientProvider } from '@launchwrighthq/client/server';
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';

/** The log lines of the fixture app, for a failing test to print. */
export const logLines: string[] = [];

export const pageRoutes = routes((r) =>
  r.group({ name: 'site', locales: 'none' }, (g) => {
    g.page('/', 'home');
    g.page('/items/:id', 'item');
    g.page('/tags/:tag', 'tag');
    g.page('/later', 'later');
  }),
);

export const qaApp = {
  tenantId: 'fixture',
  create(sections: Record<string, unknown>, env: string): App {
    return createApp({
      providers: [httpProvider, fixedSizingProvider, clientProvider],
      config: { apps: sections.apps, client: sections.client ?? {} },
      env,
      logger: jsonLogger({ write: (line: string) => void logLines.push(line) }),
    });
  },
  serve(app: App) {
    return buildHonoApp(app, [pageRoutes]);
  },
};
