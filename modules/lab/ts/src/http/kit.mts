// The Kit route: the apps whose frame servers render stories, with the switcher values of a frame.
// The call starts the frame server of each app that exists, so the Kit kinds are known.
import { PLATFORMS } from '../services/meta.mts';
import { json, type Route } from './route.mts';

export const kitRoutes: Route[] = [
  {
    method: 'GET',
    path: ['api', 'kit'],
    handle: async (ctx) => json({ apps: await ctx.kitApps(), devices: ctx.devices, platforms: [...PLATFORMS], locales: ctx.locales }),
  },
];
