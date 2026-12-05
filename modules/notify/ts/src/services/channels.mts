// The manager of the `channel` driver kind.
import { DB } from '@launchwrighthq/db';
import { type Container, type DriverFactory, LOGGER, type Logger, Manager } from '@launchwrighthq/kernel';
import { MAIL } from '@launchwrighthq/mail';
import type { Channel } from '../drivers/channel/contract.mts';
import { DiscordChannel } from '../drivers/channel/discord.mts';
import { EmailChannel } from '../drivers/channel/email.mts';
import { ExpoChannel } from '../drivers/channel/expo.mts';
import { FakeChannel } from '../drivers/channel/fake.mts';
import { InAppChannel } from '../drivers/channel/in-app.mts';
import { LogChannel } from '../drivers/channel/log.mts';
import { SlackChannel } from '../drivers/channel/slack.mts';
import { SmsChannel } from '../drivers/channel/sms.mts';
import { TelegramChannel } from '../drivers/channel/telegram.mts';
import { WebPushChannel } from '../drivers/channel/webpush.mts';
import { NOTIFY_TELEGRAM_SENDER } from '../tokens.mts';

const stdout: Pick<Logger, 'info'> = { info: (m, f) => process.stdout.write(`${JSON.stringify({ level: 'info', msg: m, ...f })}\n`) };

/**
 * The channels of config `notify.drivers`. The channel name is the driver name. A project adds a
 * channel with `extend(name, factory)` in its provider's `register()`.
 */
export class ChannelManager extends Manager<Channel> {
  protected readonly kind = 'notify';
  protected readonly drivers: Record<string, DriverFactory<Channel>> = {
    telegram: (cfg, c) => new TelegramChannel(cfg, { sender: () => (c.has(NOTIFY_TELEGRAM_SENDER) ? c.get(NOTIFY_TELEGRAM_SENDER) : undefined) }),
    email: (cfg, c) => new EmailChannel(cfg, () => c.get(MAIL)),
    webpush: (cfg) => new WebPushChannel(cfg),
    expo: (cfg) => new ExpoChannel(cfg),
    sms: (cfg) => new SmsChannel(cfg),
    slack: (cfg) => new SlackChannel(cfg),
    discord: (cfg) => new DiscordChannel(cfg),
    'in-app': (cfg, c) => new InAppChannel(cfg, () => c.get(DB)),
    log: (cfg, c) => new LogChannel(cfg, c.has(LOGGER) ? c.get(LOGGER) : stdout),
    fake: (cfg) => new FakeChannel(cfg),
  };

  /** True when a factory exists for the name. */
  knows(name: string): boolean {
    return Object.hasOwn(this.drivers, name) || this.extended.has(name);
  }

  private readonly extended = new Set<string>();

  override extend(name: string, f: DriverFactory<Channel>): this {
    this.extended.add(name);
    return super.extend(name, f);
  }

  /** The container, for the boot check of the email channel. */
  get scope(): Container {
    return this.container;
  }
}
