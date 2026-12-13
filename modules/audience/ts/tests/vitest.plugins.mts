// The audience tests compile TSX with the automatic React JSX runtime, in node and in jsdom: the
// console page and the console and kit files that it imports.
const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;

const config = { plugins: [], oxc: REACT_JSX };

export default config;
