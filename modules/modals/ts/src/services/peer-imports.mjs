// The imports of the optional peers of modals, with literal specifiers. A literal goes through the
// loader of the caller (tsx, Vite or a bundler), so the app gets one copy of each peer. The file is
// plain JavaScript, so the compiler of a project without a peer does not read the specifier.
export const importAnalytics = () => import('@launchwrighthq/analytics');
export const importQueue = () => import('@launchwrighthq/queue');
