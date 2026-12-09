// The local interfaces of the optional peer `http` of storage. The typecheck assigns the real http
// module and the routes file to them, so a change that breaks the storage provider fails the gate.
import { describe, expect, it } from 'vitest';
import { type HttpPeer, type RoutesFile, routesFile } from '../../../src/services/peers.mts';

describe('the optional peer interfaces of storage', () => {
  it('matches the real http module and the routes file of submodule http', async () => {
    const http: HttpPeer = await import('@launchwrighthq/http');
    const routes: RoutesFile = await import('../../../src/http/routes.mts');
    expect(http.HTTP_MODULE_ROUTES.name).toBe('http.moduleRoutes');
    expect((await routesFile()).storageRoutes).toBe(routes.storageRoutes);
  });
});
