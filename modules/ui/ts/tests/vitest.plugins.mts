// The Vite plugins of the ui tests. vite-plugin-solid compiles the Solid kit and the Solid test
// kit only. In `node` it writes SSR output and resolves the server build of solid-js, for
// renderToString. In `dom` (jsdom, files named *.dom.test.tsx) it writes DOM output and resolves
// the browser build, for the keyboard tests. The React kit keeps the automatic JSX runtime.
// lucide-solid ships its icons as JSX source under the `solid` condition, so they compile too.
import type { UserConfig } from 'vite';
import solid from 'vite-plugin-solid';

const SOLID_KIT = [/\/ts\/src\/solid\/.*\.tsx$/, /\/tests\/support\/solid\/.*\.tsx$/, /[\\/]lucide-solid[\\/]dist[\\/]source[\\/].*\.jsx$/];
const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;

export default (env: 'node' | 'dom'): Pick<UserConfig, 'plugins' | 'oxc'> => ({
  plugins: [env === 'node' ? solid({ ssr: true, include: SOLID_KIT }) : solid({ include: SOLID_KIT })],
  oxc: REACT_JSX,
});
