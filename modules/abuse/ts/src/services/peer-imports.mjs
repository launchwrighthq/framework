// The imports of the optional peers that the abuse package root loads, with literal specifiers. A
// literal goes through the loader of the caller (tsx, Vite or a bundler), so the app gets one copy
// of each peer, and a peer source with parameter properties loads. The file is plain JavaScript, so
// the compiler of a project without the peers does not read the specifiers.
export const importCache = () => import('@launchwrighthq/cache');
export const importDb = () => import('@launchwrighthq/db');
export const importHttp = () => import('@launchwrighthq/http');
export const importQueue = () => import('@launchwrighthq/queue');
