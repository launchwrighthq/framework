// The Vite plugins of the auth tests. In the `dom` project, vite-plugin-solid compiles the Solid
// screens, the Solid kit of `ui` and the Solid tests; the React files keep the automatic JSX
// runtime through their `@jsxImportSource react` pragma.
//
// The DOM test files also run the end-to-end specs, which load the server modules. So `dom` runs in
// `support/jsdom-ssr.mts`: jsdom with the `ssr` transform, because the `client` transform rewrites
// `new URL(..., import.meta.url)` of the server modules into a dev-server URL. The `ssr` side keeps
// the Node conditions, so Node-only packages load; solid-js is aliased to its browser build.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import solid from 'vite-plugin-solid';

const SOLID = [/\/auth\/ts\/src\/ui\/services\/solid\/.*\.tsx$/, /\/ui\/ts\/src\/solid\/.*\.tsx$/, /\/auth\/ts\/tests\/.*\/solid\/.*\.dom\.test\.tsx$/];
const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;
const solidDir = dirname(createRequire(new URL('../package.json', import.meta.url)).resolve('solid-js/package.json'));
const SOLID_BROWSER = [
  { find: /^solid-js$/, replacement: join(solidDir, 'dist/dev.js') },
  { find: /^solid-js\/web$/, replacement: join(solidDir, 'web/dist/dev.js') },
  { find: /^solid-js\/store$/, replacement: join(solidDir, 'store/dist/dev.js') },
];

/** vite-plugin-solid adds `browser` to the `ssr` conditions of a test run; Node-only packages such as the AWS SDK then load their browser build. */
const nodeConditions: Plugin = {
  name: 'lw-auth-node-conditions',
  enforce: 'post',
  configEnvironment(name, config) {
    if (name === 'ssr' && config.resolve?.conditions) config.resolve.conditions = config.resolve.conditions.filter((c) => c !== 'browser');
  },
};

/** The browser build of solid-js, jsdom with the `ssr` transform, and solid-js inlined. */
const domSetup: Plugin = {
  name: 'lw-auth-dom',
  config: () => ({
    resolve: { alias: SOLID_BROWSER },
    test: {
      environment: join(import.meta.dirname, 'support', 'jsdom-ssr.mts'),
      server: { deps: { inline: [/solid-js/, /@solidjs\/testing-library/] } },
    },
  }),
};

export default (env: 'node' | 'dom') => (env === 'dom' ? { plugins: [solid({ include: SOLID }), nodeConditions, domSetup], oxc: REACT_JSX } : { plugins: [] });
