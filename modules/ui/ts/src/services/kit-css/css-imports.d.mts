// A kit module imports the CSS file of its part for the bundler. This declares those imports to
// TypeScript. The kit context of each kit references this file, so the type check of a project
// with no Vite client types finds it too. TypeScript takes the first pattern that matches, so this
// one can win over the `*.module.css` of `vite/client`: it gives a CSS module the same class names.
declare module '*.css' {
  const classes: { readonly [name: string]: string };
  export default classes;
}
