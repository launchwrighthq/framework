import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'modproject',
  modules: {
    env: {},
    db: { driver: 'pglite' },
    config: { refreshMs: 0 },
    ci: { gate: [{ name: 'say', cmd: 'echo gate-ran-$((20 + 22))' }] },
  },
  dev: {
    surfaces: {
      api: { cmd: 'node -e 0' },
      web: { cmd: 'node -e 0', optional: true },
    },
  },
});
