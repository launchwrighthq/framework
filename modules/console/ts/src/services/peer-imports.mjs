// The imports of the optional peers of console, with literal specifiers. A literal goes through the
// loader of the caller (tsx, Vite or a bundler), so the app gets one copy of each peer. The file is
// plain JavaScript, so the compiler of a project without a peer does not read the specifier.
export const importQueue = () => import('@launchwrighthq/queue');
