import { ABTEST_CATALOG } from '@launchwrighthq/abtests';
import { APPROVAL_NOTICES, notifyNoticeChannel } from '@launchwrighthq/approvals';
import { CONFIG_REGISTRY } from '@launchwrighthq/config';
import { provider } from '@launchwrighthq/kernel';
import { NOTIFY } from '@launchwrighthq/notify';
import { FakePixel, PARTNERS, PIXEL_DRIVERS } from '@launchwrighthq/partners';
import { botDeps, partnerBotsTelegram, partnersFeature, telegramNoticeChannel } from '@launchwrighthq/partners/telegram';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { REFERRAL_LINKS, REWARD_KINDS, SHARE_SOURCES } from '@launchwrighthq/referrals';
import { referralStartDeps, referralStartFeature } from '@launchwrighthq/referrals/telegram';
import { TELEGRAM_FEATURES } from '@launchwrighthq/telegram';
import { USERBOTS_TRANSPORT } from '@launchwrighthq/userbots';
import { abtestsCatalog } from '../domain/abtests/catalog.mts';
import { creditPackSource, creditsRewardKind } from '../domain/referrals/rewards.mts';
import { demoTelegram } from '../domain/userbots/telegram.mts';
import { playgroundConfig } from '../modules/settings/index.mts';
import notesPermissions from '../permissions.mts';
import startFeature from '../telegram/start.feature.mts';
import trialFeature from '../telegram/trial.feature.mts';

/**
 * The bindings of playground: the product permission leaves, the dynamic config registry, the A/B
 * test catalog, the referral reward kind and share source, the fake pixel drivers of the partner
 * integrations, the partner bots on the managed bot manager, the fake Telegram of `userbots`, the Telegram features, with the
 * partner commands when `partners` is on and the referral `/start` when `referrals` is on, and the channel of the staff notice of a new request:
 * `notify` when it is on, else the brand bot. The `tenancy` provider mounts the tenant middleware
 * itself, before the guards.
 * A project replaces a module binding or extends a driver manager here.
 */
export default provider({
  name: 'app',
  requires: ['kernel', 'http', 'rbac', 'telegram', 'config'],
  register(app) {
    app.get(PERMISSIONS).register(notesPermissions);
    app.instance(CONFIG_REGISTRY, playgroundConfig);
    app.instance(ABTEST_CATALOG, abtestsCatalog);
    if (app.has(REWARD_KINDS)) {
      app.get(REWARD_KINDS).register(creditsRewardKind);
      app.get(SHARE_SOURCES).register(creditPackSource);
    }
    // The playground sends no conversion to a vendor: each pixel type answers from the fake driver.
    if (app.has(PIXEL_DRIVERS)) {
      app.instance(PIXEL_DRIVERS, { meta: new FakePixel({ field: 'fbEvent' }), tiktok: new FakePixel({ field: 'ttEvent' }), googleAds: new FakePixel({ field: 'actionId' }), ga4: new FakePixel({ field: 'gaEvent' }) });
    }
    if (app.has(USERBOTS_TRANSPORT)) app.instance(USERBOTS_TRANSPORT, demoTelegram.transport);
    // The partner bots run on the managed bot manager of telegram.
    if (app.has(PARTNERS)) partnerBotsTelegram(app);
  },
  boot(app) {
    // The playground features answer on the brand bot only: a managed bot runs the leased bot feature.
    const brand = ['brand'];
    app.get(TELEGRAM_FEATURES).add({ ...startFeature, bots: brand }, { ...trialFeature, bots: brand });
    if (app.has(REFERRAL_LINKS)) app.get(TELEGRAM_FEATURES).add(referralStartFeature(referralStartDeps(app), { bots: brand }));
    if (app.has(PARTNERS)) app.get(TELEGRAM_FEATURES).add(partnersFeature(botDeps(app), { bots: brand }));
    if (app.has(APPROVAL_NOTICES)) {
      if (app.has(NOTIFY)) app.get(APPROVAL_NOTICES).use(notifyNoticeChannel(app.get(NOTIFY)));
      else if (app.has(PARTNERS)) app.get(APPROVAL_NOTICES).use(telegramNoticeChannel(app));
    }
  },
});
