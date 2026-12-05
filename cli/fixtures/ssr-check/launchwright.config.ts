export default {
  apps: {
    api: { runtime: 'node', path: 'apps/api' },
    client: { runtime: 'web', path: 'apps/client', servedBy: 'api' },
    console: { runtime: 'web', path: 'apps/console', servedBy: 'api', ssr: false },
  },
};
