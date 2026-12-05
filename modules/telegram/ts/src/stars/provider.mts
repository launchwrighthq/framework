// `telegramStarsProvider`: adds the Stars feature to the engine. It needs the `payments` module
// with a `telegram-stars` driver configured.
import { BootError, CONFIG, LaunchwrightError, provider, type Provider } from '@launchwrighthq/kernel';
import { PAYMENT_DRIVERS, PAYMENTS, TelegramStarsPaymentDriver } from '@launchwrighthq/payments';
import { TELEGRAM, TELEGRAM_BOTS, TELEGRAM_FEATURES } from '../tokens.mts';
import { starsFeature, type StarsFeatureOptions } from './services/stars.mts';

export function starsProvider(opts: StarsFeatureOptions = {}): Provider {
  const driver = opts.driver ?? 'telegram-stars';
  return provider({
    name: 'telegram.stars',
    requires: ['telegram', 'payments'],
    register: () => undefined,
    boot(app) {
      if (!app.get(PAYMENT_DRIVERS).isConfigured(driver)) {
        const key = `payments.drivers.${driver}`;
        throw new BootError('telegram.stars.driver', `Boot failed in module "telegram": key "${key}" is missing; the stars submodule sells through it. Check ${app.get(CONFIG).envFile}.`, {
          context: { module: 'telegram', key, envFile: app.get(CONFIG).envFile },
        });
      }
      // Stars go to the bot that sells: the driver reads the seller's token from the bot registry.
      const stars = app.get(PAYMENT_DRIVERS).driver(driver);
      if (stars instanceof TelegramStarsPaymentDriver) {
        stars.sellerTokens = async (seller) => {
          const bot = await app.get(TELEGRAM_BOTS).get(Number(seller));
          if (!bot) throw new LaunchwrightError('telegram.bots.unknown', `No active bot has id ${seller}.`, { context: { botId: seller } });
          return app.get(TELEGRAM_BOTS).token(bot);
        };
      }
      app.get(TELEGRAM_FEATURES).add(starsFeature(() => app.get(PAYMENTS), opts));
      app.get(TELEGRAM).reset();
    },
  });
}

/** The Stars provider with the default driver name `telegram-stars`. */
export const telegramStarsProvider = starsProvider();
