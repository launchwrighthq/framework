// The public API of @launchwrighthq/config/public: the route that serves the public keys. It
// needs the `http` module; the main entry of config does not.
export { publicConfig } from './http/public.mts';
export { configRoutes } from './routes.mts';
