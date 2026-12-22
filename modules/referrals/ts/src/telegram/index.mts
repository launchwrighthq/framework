// @launchwrighthq/referrals/telegram: the `/start` of the product's own bot. Add the feature after
// boot: `app.get(TELEGRAM_FEATURES).add(referralStartFeature(referralStartDeps(app), { bots: ['brand'] }))`.
export { REFERRAL_START_FEATURE, type ReferralStartDeps, referralStartDeps, referralStartFeature, type ReferralStartFeature, type ReferralStartOptions, type StartContext } from './services/start.mts';
