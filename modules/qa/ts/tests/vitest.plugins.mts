// The transform options of the qa tests. The React fixture app renders through the React kit of ui,
// whose `.tsx` files keep their JSX for the app build; the tests compile it with the automatic
// runtime of React.
const REACT_JSX = { jsx: { runtime: 'automatic', importSource: 'react' } } as const;

export default () => ({ plugins: [], oxc: REACT_JSX });
