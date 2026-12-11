// The imports of the optional peers of notify, with literal specifiers. A literal goes through the
// loader of the caller (tsx, Vite or a bundler), so the app gets one copy of each peer. The file is
// plain JavaScript, so the compiler of a project without a peer does not read the specifier.
export const importTelegram = () => import('@launchwrighthq/telegram');
export const importBotApi = () => import('@launchwrighthq/telegram/bot-api');
