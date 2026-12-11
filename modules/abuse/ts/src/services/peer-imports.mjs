// The imports of the optional peers of abuse, with literal specifiers. A literal goes through the
// loader of the caller (tsx, Vite or a bundler), so the app gets one copy of each peer. The file is
// plain JavaScript, so the compiler of a project without a peer does not read the specifier.
export const importAudit = () => import('@launchwrighthq/audit');
export const importCache = () => import('@launchwrighthq/cache');
export const importDb = () => import('@launchwrighthq/db');
export const importHttp = () => import('@launchwrighthq/http');
export const importQueue = () => import('@launchwrighthq/queue');
