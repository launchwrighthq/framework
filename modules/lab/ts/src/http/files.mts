// The static file route `/lab/files/<repository path>`. An HTML page, such as a custom page, gets
// the session token and the scroll style last in its head, so `/lab/sdk.js` can post answers.
import { readServedFile } from '../services/files.mts';
import type { Route } from './route.mts';

export function tokenMeta(token: string): string {
  return `<meta name="lab-token" content="${token}">`;
}

export const fileRoutes: Route[] = [
  {
    method: 'GET',
    path: ['files', '*'],
    async handle(ctx, _req, { rest = '' }) {
      const file = await readServedFile(ctx.root, ctx.config.serve, rest, tokenMeta(ctx.token));
      return { status: 200, type: file.type, body: file.body };
    },
  },
];
