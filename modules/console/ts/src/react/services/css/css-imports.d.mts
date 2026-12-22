// A console module imports the CSS file of its part for the bundler. This declares those imports to
// the type check of this package. A project gets the same declaration from the kit context of
// `@launchwrighthq/ui/react`, which the console imports.
declare module '*.css' {}
