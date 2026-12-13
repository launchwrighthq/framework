// @launchwrighthq/partners/telegram: the bot commands of `partners`. Add them after boot:
// `app.get(TELEGRAM_FEATURES).add(partnersFeature(botDeps(app)))`.
export { ADD_WIZARD, type AddInput, type AddState, addWizard } from './services/add-wizard.mts';
export { type BotDeps, botDeps } from './services/deps.mts';
export { LIST_LIMIT, partnersFeature, type PartnersFeatureOptions, REMOVE_ACTION } from './services/feature.mts';
export { listText, loginText, NO_HOST, statusText, utc, welcomeText } from './services/texts.mts';
