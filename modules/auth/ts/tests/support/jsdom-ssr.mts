// jsdom with the `ssr` transform of Vite. The end-to-end specs load the server modules (`mail`
// reads its layouts with `new URL(..., import.meta.url)`), and the `client` transform of a DOM
// environment rewrites that pattern into a dev-server URL. The screens still compile to DOM output.
import { builtinEnvironments, type Environment } from 'vitest/runtime';

const jsdomSsr: Environment = { ...builtinEnvironments.jsdom, name: 'jsdom-ssr', viteEnvironment: 'ssr' };

export default jsdomSsr;
