// A small project for the dev tests. The surfaces are Node scripts in surfaces/. The env files
// have names outside `.env*`, so no secret guard treats them as real env files.
const config = {
  dev: {
    project: 'fixture',
    envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' },
    services: {
      postgres: { when: 'DATABASE_URL is loopback' },
    },
    surfaces: {
      api: { cmd: 'node surfaces/server.mjs', port: 47100, envSlice: 'api' },
      web: { cmd: 'node --env-file={envFile} surfaces/server.mjs', port: 47200, envSlice: 'web', tunnel: 'always' },
      admin: { cmd: 'node surfaces/server.mjs', port: 47300, optional: true, tunnel: 'required' },
    },
  },
  tunnel: { default: 'fake' },
};

export default config;
