// The broadcasts tests compile TSX with the automatic React JSX runtime, in node and in jsdom.
import type { UserConfig } from 'vite';

const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;

const config: Pick<UserConfig, 'plugins' | 'oxc'> = { plugins: [], oxc: REACT_JSX };

export default config;
