// The Vite plugins of the modals tests. The Solid adapter has no JSX, so vite-plugin-solid compiles
// no file here: in `dom` it only sets the browser conditions, so solid-js resolves its browser
// build and its effects run. The React files keep the automatic JSX runtime.
import type { UserConfig } from 'vite';
import solid from 'vite-plugin-solid';

const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;

export default (env: 'node' | 'dom'): Pick<UserConfig, 'plugins' | 'oxc'> => ({
  plugins: env === 'dom' ? [solid({ include: [/\/tests\/support\/solid\/.*\.tsx$/] })] : [],
  oxc: REACT_JSX,
});
