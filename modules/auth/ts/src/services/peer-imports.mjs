// The imports of the optional peers of auth, with literal specifiers. A literal goes through the
// loader of the caller (tsx, Vite or a bundler), so the app gets one copy of each peer. The file is
// plain JavaScript, so the compiler of a project without a peer does not read the specifier.
export const importMail = () => import('@launchwrighthq/mail');
export const importQueue = () => import('@launchwrighthq/queue');
export const importNotify = () => import('@launchwrighthq/notify');
export const importTelegramMiniApp = () => import('@launchwrighthq/telegram/miniapp');
