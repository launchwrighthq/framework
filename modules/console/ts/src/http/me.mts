// GET /v1/console/me: the signed-in operator, the leaves, the tenant, the environment, the version and the release.
import { endpoint } from '@launchwrighthq/api';
import { type ConsoleInfo, meOf } from '../services/info.mts';
import { meSchema } from '../services/wire.mts';

/** The first call of the console. The shell builds the sidebar and the route table from its `permissions` and `modules`. */
export function meEndpoint(info: ConsoleInfo) {
  return endpoint({
    summary: 'The signed-in console operator',
    description: 'The actor, the permission leaves in the tenant, the environment, the version and the release id of the server stamp, and the installed modules.',
    tags: ['console'],
    output: meSchema,
    permission: 'console.enter',
    handle: ({ ctx }) => meOf(ctx, info),
  });
}
