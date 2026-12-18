// The Vite plugins of the client tests. vite-plugin-solid compiles the Solid pages of
// tests/support/solid/, the Solid kit of ui and the JSX source of @solidjs/router. In `node` it
// writes SSR output (`ssr: true`) and resolves the server build of solid-js. In `dom` (jsdom,
// files named *.dom.test.tsx) it writes DOM output with `hydratable` and resolves the browser dev
// build. The React pages keep the automatic JSX runtime. lucide-solid ships its icons as JSX
// source under the `solid` condition, so Vite compiles them and Node never loads them as they are.
import solid from 'vite-plugin-solid';

/** The Solid files of the tests, also for the SSR server that a jsdom test starts. */
export const SOLID_FILES = [
  /[\\/]tests[\\/]support[\\/]solid[\\/].*\.tsx$/,
  /[\\/]ui[\\/]ts[\\/]src[\\/]solid[\\/].*\.tsx$/,
  /[\\/]@solidjs[\\/]router[\\/]dist[\\/].*\.jsx$/,
  /[\\/]lucide-solid[\\/]dist[\\/]source[\\/].*\.jsx$/,
];
/** The `ssr` options that keep the icons of the Solid kit in the Vite transform. */
export const LUCIDE_SSR = { noExternal: ['lucide-solid'] };
const lucideInline = { name: 'lucide-inline', config: () => ({ ssr: LUCIDE_SSR, test: { server: { deps: { inline: [/lucide-solid/] } } } }) };
const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;

/** The Solid plugin of a browser build: DOM output with `hydratable`. A test that runs Vite `build` passes it too. */
export const solidBrowser = () => solid({ include: SOLID_FILES, solid: { hydratable: true } });

export default (env: 'node' | 'dom') => ({
  plugins: [env === 'node' ? solid({ ssr: true, include: SOLID_FILES }) : solidBrowser(), lucideInline],
  oxc: REACT_JSX,
});
