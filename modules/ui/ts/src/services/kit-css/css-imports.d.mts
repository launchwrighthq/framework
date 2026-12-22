// A kit module imports the CSS file of its part for the bundler. This declares those imports to
// TypeScript. The kit context of each kit references this file, so the type check of a project
// with no Vite client types finds it too.
declare module '*.css' {}
