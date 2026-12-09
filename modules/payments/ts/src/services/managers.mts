import { CLOCK, type DriverFactory, LOGGER, Manager } from '@launchwrighthq/kernel';
import { AppStorePaymentDriver } from '../drivers/payment/app-store.mts';
import type { PaymentDriver } from '../drivers/payment/contract.mts';
import { FakePaymentDriver } from '../drivers/payment/fake.mts';
import { GooglePlayPaymentDriver } from '../drivers/payment/google-play.mts';
import { RelayPaymentDriver } from '../drivers/payment/relay.mts';
import { StripePaymentDriver } from '../drivers/payment/stripe.mts';
import { TelegramStarsPaymentDriver } from '../drivers/payment/telegram-stars.mts';
import { WhopPaymentDriver } from '../drivers/payment/whop.mts';
import { CHAIN_READER } from '../tokens.mts';

/**
 * The payment drivers. Config `payments.default` and `payments.drivers.<name>`. A project adds a
 * driver with `extend(name, factory)` in its provider's `register()`.
 */
export class PaymentManager extends Manager<PaymentDriver> {
  protected readonly kind = 'payments';
  protected readonly drivers: Record<string, DriverFactory<PaymentDriver>> = {
    stripe: (cfg, c) => new StripePaymentDriver(cfg, { clock: c.get(CLOCK) }),
    whop: (cfg, c) => new WhopPaymentDriver(cfg, { clock: c.get(CLOCK) }),
    relay: (cfg, c) =>
      new RelayPaymentDriver(cfg, {
        clock: c.get(CLOCK),
        ...(c.has(CHAIN_READER) ? { chain: c.get(CHAIN_READER) } : {}),
        ...(c.has(LOGGER) ? { log: c.get(LOGGER).child({ module: 'payments' }) } : {}),
      }),
    'telegram-stars': (cfg, c) => new TelegramStarsPaymentDriver(cfg, { clock: c.get(CLOCK) }),
    'app-store': (cfg, c) => new AppStorePaymentDriver(cfg, { clock: c.get(CLOCK) }),
    'google-play': (cfg, c) => new GooglePlayPaymentDriver(cfg, { clock: c.get(CLOCK) }),
    fake: (cfg, c) => new FakePaymentDriver(cfg, { clock: c.get(CLOCK) }),
  };

  /** The drivers that take checkouts and webhooks: the default and each one in `drivers`. */
  configured(): string[] {
    return [...new Set([this.config.default, ...Object.keys(this.config.drivers ?? {})])];
  }

  /** True when `name` is configured. A webhook for any other name gets 404. */
  isConfigured(name: string): boolean {
    return this.configured().includes(name);
  }
}
