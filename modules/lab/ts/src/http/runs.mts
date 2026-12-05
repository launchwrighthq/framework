// The run route: one run of a `data` or `model` experiment with its first cases or rows.
import { json, type Route } from './route.mts';

export const runRoutes: Route[] = [
  {
    method: 'GET',
    path: ['api', 'experiments', ':slug', 'runs', ':id'],
    handle: async (ctx, _req, { slug = '', id = '' }) => json(await ctx.services.readRun(ctx.root, slug, id)),
  },
];
