// @launchwrighthq/partners/telegram: the bot commands of `partners`. Add them after boot:
// `app.get(TELEGRAM_FEATURES).add(partnersFeature(botDeps(app)))`. The custom bots run on the
// managed bot manager of `telegram`: call `partnerBotsTelegram(app)` in `register()`, and mount
// `partnerBotLaunchRoutes()` for the Mini App launch through a partner bot.
export { BOT_OWNER_LEAF, partnerBotsTelegram, type PartnerBotsOptions, readUsernamePage } from './services/bots.mts';
export { ADD_WIZARD, type AddInput, type AddState, addWizard } from './services/add-wizard.mts';
export { type BotDeps, botDeps } from './services/deps.mts';
export { type BotLaunchAnswer, type BotLaunchOptions, partnerBotLaunchRoutes, postBotLaunch } from './services/launch.mts';
export { telegramNoticeChannel, type TelegramNoticeOptions } from './services/request-notices.mts';
export { LIST_LIMIT, partnersFeature, type PartnersFeatureOptions, REMOVE_ACTION } from './services/feature.mts';
export { DOC_PAGES, documentationText, listText, loginText, NO_HOST, statusText, utc, welcomeText } from './services/texts.mts';
