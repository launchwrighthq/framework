// The Vite plugins of the notify tests. In `dom`, vite-plugin-solid compiles the Solid parts of
// `notify/ui`, the Solid kit of `ui` and the Solid tests. The React files keep the automatic JSX
// runtime through their `@jsxImportSource react` pragma.
import type { UserConfig } from 'vite';
import solid from 'vite-plugin-solid';

const SOLID = [/\/notify\/ts\/src\/ui\/services\/solid\/.*\.tsx$/, /\/ui\/ts\/src\/solid\/.*\.tsx$/, /\/notify\/ts\/tests\/.*\/solid\/.*\.dom\.test\.tsx$/];
const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;

export default (env: 'node' | 'dom'): Pick<UserConfig, 'plugins' | 'oxc'> => (env === 'dom' ? { plugins: [solid({ include: SOLID })], oxc: REACT_JSX } : { plugins: [] });
