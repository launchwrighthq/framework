// The Vite plugins of the abtests tests. In `dom` (jsdom, files named *.dom.test.tsx),
// vite-plugin-solid compiles the Solid hooks and the Solid test only; the React files keep the
// automatic JSX runtime through their `@jsxImportSource react` pragma.
import type { PluginOption } from 'vite';
import solid from 'vite-plugin-solid';

const SOLID = [/\/abtests\/ts\/src\/client\/services\/solid\.tsx$/, /\/abtests\/ts\/tests\/unit\/client\/services\/solid\.dom\.test\.tsx$/];
const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;

export default (env: 'node' | 'dom'): { plugins: PluginOption[]; oxc: typeof REACT_JSX } => (env === 'dom' ? { plugins: [solid({ include: SOLID })], oxc: REACT_JSX } : { plugins: [], oxc: REACT_JSX });
