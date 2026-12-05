import { describe, expect, it } from 'vitest';
import {
  BaseDriver,
  CONFIG,
  createApp,
  jsonLogger,
  Manager,
  type ManagerConfig,
  provider,
  token,
  z,
} from '../../src/index.mts';

// The example of modules/kernel/README.md. It must compile and run.

interface MailTransport extends BaseDriver {
  send(to: string): Promise<string>;
}

class LogTransport extends BaseDriver implements MailTransport {
  constructor(_cfg: Record<string, unknown>) {
    super('log', '1', ['templates']);
  }
  async send(to: string) {
    return `log:${to}`;
  }
}

class MailgunTransport extends BaseDriver implements MailTransport {
  private readonly cfg: { apiKey: string };
  constructor(cfg: Record<string, unknown>) {
    super('mailgun', '1', ['templates']);
    this.cfg = z.object({ apiKey: z.string() }).parse(cfg);
  }
  async send(to: string) {
    return `mailgun:${to}:${this.cfg.apiKey.length}`;
  }
}

class MailManager extends Manager<MailTransport> {
  protected kind = 'mail';
  protected requiredCapabilities = ['templates'];
  protected drivers = {
    log: (cfg: Record<string, unknown>) => new LogTransport(cfg),
    mailgun: (cfg: Record<string, unknown>) => new MailgunTransport(cfg),
  };
}

const MAIL = token<MailManager>('mail');

const mailProvider = provider({
  name: 'mail',
  requires: ['kernel'],
  config: {
    section: 'mail',
    schema: z.object({ default: z.string().default('log'), drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}) }),
  },
  register(app) {
    app.singleton(MAIL, (c) => new MailManager(c.get(CONFIG).section<ManagerConfig>('mail'), c));
  },
  boot(app) {
    app.get(MAIL).checkDrivers();
  },
});

describe('README example', () => {
  it('boots, sends with the default and a named driver, and takes an extension', async () => {
    const app = createApp({
      providers: [mailProvider],
      config: { mail: { default: 'log', drivers: { mailgun: { apiKey: 'k' } } } },
      env: 'local',
      logger: jsonLogger({ write: () => undefined }),
    });
    await app.boot();
    expect(await app.get(MAIL).driver().send('a@b.c')).toBe('log:a@b.c');
    expect(await app.get(MAIL).driver('mailgun').send('a@b.c')).toBe('mailgun:a@b.c:1');
    const own = app.get(MAIL).build('mailgun', { domain: 'b.example' });
    expect(own).not.toBe(app.get(MAIL).driver('mailgun'));
    expect(await own.send('a@b.c')).toBe('mailgun:a@b.c:1');
    app.get(MAIL).extend('postmark', (cfg) => new LogTransport(cfg));
    expect(app.get(MAIL).driver('postmark').name).toBe('log');
    await app.shutdown();
  });
});
