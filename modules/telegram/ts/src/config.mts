// Config section `telegram`.
import { z } from '@launchwrighthq/kernel';
import { CONFIRM_TTL_MS } from './engine/services/confirm.mts';
import { DEFAULT_CADENCE_MS } from './engine/services/loader.mts';
import { DEFAULT_WIZARD_TTL_MS } from './engine/services/router.mts';
import { HASH_TTL_MS } from './menu/services/menu-sync.mts';
import { RECORD_TTL_MS } from './menu/services/release-sync.mts';
import { DEFAULT_WINDOW_MS } from './services/alert.mts';

const driverSet = (defaultDriver: string) =>
  z.strictObject({
    default: z.string().min(1).default(defaultDriver),
    drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  });

/**
 * A driver set for state that replicas share. With no `default`, the provider picks `db` when the
 * `db` provider is bound, else `memory`. A deployed env refuses `memory`.
 */
const sharedDriverSet = () =>
  z.strictObject({
    default: z.string().min(1).optional(),
    drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  });

const profileText = z.union([
  z.string().min(1),
  z.strictObject({ key: z.string().min(1), values: z.record(z.string(), z.union([z.string(), z.number()])).optional() }),
]);

/** A bot profile: name, descriptions and the menu button. */
const profileConfig = z
  .strictObject({
    name: profileText.optional(),
    description: profileText.optional(),
    shortDescription: profileText.optional(),
    menuButton: z.strictObject({ text: profileText, url: z.url() }).optional(),
  })
  .default({});

/** The name of an owner account in `lw tg account`. */
export const ACCOUNT_LABEL = /^[a-z][a-z0-9]{1,15}$/;

/** The name of a bot in `telegram.bots`. It is a file name too: `<receiptsDir>/<env>/<bot>.json`. */
export const botNameSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/, 'is not a bot name (lower case, a letter first)');

const insideProject = (path: string): boolean => !/^([/\\]|[A-Za-z]:)/.test(path) && !path.split(/[/\\]/).includes('..');

/** A file of the project, relative to its root, with one of the extensions `types`. */
const projectFile = (types: readonly string[]) =>
  z.string().refine((path) => insideProject(path) && types.some((t) => path.toLowerCase().endsWith(`.${t}`)), {
    message: `is not a path inside the project that ends in ${types.join(', ')}`,
  });

const IMAGES = ['png', 'jpg', 'jpeg'] as const;
const httpsUrl = z.url({ protocol: /^https$/ });

/** What `lw tg setup <bot>` sets in BotFather. A step without a value is skipped. */
export const botSetupConfig = z.strictObject({
  /** The owner account of the bot, by its label. `--account` wins. */
  account: z.string().regex(ACCOUNT_LABEL, 'is not an account label').optional(),
  /** The env key that the bot token goes into. */
  tokenKey: z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'is not an env key').default('TELEGRAM_BOT_TOKEN'),
  /** The display name that BotFather gives a new bot. */
  name: z.string().min(1).max(64).optional(),
  /** The placeholder of inline mode. `false` turns inline mode off. */
  inline: z.union([z.string().min(1).max(64), z.literal(false)]).optional(),
  /** Whether the bot can join groups. */
  groups: z.boolean().optional(),
  /** With `true`, the bot gets only the group messages that are for it. */
  groupPrivacy: z.boolean().optional(),
  /** The URL of the Main Mini App. */
  mainApp: httpsUrl.optional(),
  privacyUrl: httpsUrl.optional(),
  /** An image of 640x360, or an mp4 without sound of 320x180, 640x360 or 960x540. */
  descriptionPicture: projectFile([...IMAGES, 'mp4']).optional(),
  /** The media previews of the Main Mini App, in order. */
  previews: z.array(projectFile([...IMAGES, 'mp4'])).min(1).optional(),
  /** The splash screen of the Mini Apps: an SVG icon, and one colour for the background and the header. */
  splash: z.strictObject({ icon: projectFile(['svg']), colour: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'is not a colour (#RRGGBB)') }).optional(),
  /** The named Mini App of `t.me/<bot>/<shortName>`. The photo has 640x360 pixels. */
  app: z
    .strictObject({
      shortName: z.string().regex(/^[A-Za-z0-9_]{3,30}$/, 'is not a short name (3 to 30 letters, digits and "_")'),
      title: z.string().min(1),
      description: z.string().min(1),
      photo: projectFile(IMAGES),
      url: httpsUrl,
    })
    .optional(),
});
export type BotSetupConfig = z.infer<typeof botSetupConfig>;

/** One bot of config `telegram.bots.<name>`. */
export const staticBotConfig = z
  .strictObject({
    /** The token. With the `config` vault it is required; with another vault, give `id`. */
    token: z.string().regex(/^[1-9][0-9]{0,15}:[A-Za-z0-9_-]{20,}$/, 'is not a bot token (<bot id>:<secret>)').optional(),
    /** The bot id: the token prefix. Taken from the token when absent. */
    id: z.number().int().positive().optional(),
    username: z.string().min(1).optional(),
    transport: z.enum(['webhook', 'polling']).default('webhook'),
    /** A manager bot: its `managed_bot` updates adopt managed bots. */
    manager: z.boolean().default(false),
    tenantId: z.uuid().optional(),
    /** The BotFather checklist: row key to on (true) or off (false). */
    checklist: z.record(z.string(), z.boolean()).default({}),
    /** The values of `lw tg setup`. */
    setup: botSetupConfig.optional(),
    /** The profile that `lw tg menu sync` sets. */
    profile: profileConfig,
  })
  .refine((b) => b.token !== undefined || b.id !== undefined, { message: 'needs a token or an id', path: ['token'] });

export const telegramConfig = z.strictObject({
  /** Default `https://api.telegram.org`. */
  apiUrl: z.url().default('https://api.telegram.org'),
  /** The longest wait for one Bot API answer. */
  timeoutMs: z.number().int().positive().default(10_000),
  bots: z.record(botNameSchema, staticBotConfig).default({}),
  /** The folder of the setup receipts, relative to the project root. `lw tg setup` writes `<env>/<bot>.json` in it. */
  receiptsDir: z.string().min(1).refine(insideProject, { message: 'is not a folder inside the project' }).default('infra/telegram'),
  webhook: z
    .strictObject({
      /** The master secret of every bot's `secret_token` (HMAC per bot id). At least 32 characters. */
      secret: z.string().min(32).optional(),
      /** The public origin of the webhook route, for `lw tg webhook set`. */
      baseUrl: z.url().optional(),
      /** The route prefix. The route is `<path>/:botId`. */
      path: z
        .string()
        .regex(/^\/[A-Za-z0-9/_-]*[A-Za-z0-9_-]$/)
        .default('/tg/bots'),
      maxConnections: z.number().int().min(1).max(100).optional(),
      bodyLimit: z.union([z.string(), z.number()]).default('1mb'),
      /** The most updates that run at once per process. Over it, the route answers 503 with `Retry-After: 1`. */
      maxInFlight: z.number().int().positive().default(32),
    })
    .prefault({}),
  polling: z
    .strictObject({
      timeoutSec: z.number().int().min(0).max(50).default(30),
      limit: z.number().int().min(1).max(100).default(100),
      standbyMs: z.number().int().positive().default(5000),
      idleMs: z.number().int().min(0).default(500),
      /** How often the pollers read the bot list again. 0 reads it once. */
      rescanMs: z.number().int().min(0).default(30_000),
    })
    .default({ timeoutSec: 30, limit: 100, standbyMs: 5000, idleMs: 500, rescanMs: 30_000 }),
  /** `memory`, `cache` or `db`. Default `db` when `db` is bound, else `memory`. */
  sessions: sharedDriverSet().extend({ ttlMs: z.number().int().positive().default(24 * 3_600_000) }).default({ drivers: {}, ttlMs: 24 * 3_600_000 }),
  /** `memory`, `cache` (shared by every process on one Redis) or `db`. Default `db` when `db` is bound, else `memory`. */
  rateGate: sharedDriverSet().default({ drivers: {} }),
  /** `memory`, `db`, `redis` or `fake`. The keyed state store behind a button. Default `db` when `db` is bound, else `memory`. */
  state: sharedDriverSet().default({ drivers: {} }),
  /** `config`, `secrets` or `sealed`. */
  vault: driverSet('config').default({ default: 'config', drivers: {} }),
  limits: z
    .strictObject({
      perBotPerSec: z.number().int().min(1).max(30).default(29),
      perChatPerSec: z.number().int().min(1).default(1),
      perGroupPerMin: z.number().int().min(1).default(20),
      paidPerSec: z.number().int().min(1).max(1000).default(1000),
      maxServerRetries: z.number().int().min(0).default(3),
    })
    .default({ perBotPerSec: 29, perChatPerSec: 1, perGroupPerMin: 20, paidPerSec: 1000, maxServerRetries: 3 }),
  /** Transport hardening: the honored flood-wait cap. A `retry_after` over it is rethrown. */
  transport: z
    .strictObject({ floodCapSec: z.number().int().positive().default(60) })
    .default({ floodCapSec: 60 }),
  /** The default of the maintenance switch when the state store holds no flag. Off by default. */
  maintenance: z.boolean().default(false),
  callbacks: z.strictObject({ refTtlMs: z.number().int().positive().default(30 * 24 * 3_600_000) }).default({ refTtlMs: 30 * 24 * 3_600_000 }),
  /** Roles from config: the default `ConfigRoleProvider`. */
  access: z
    .strictObject({
      defaultRoles: z.array(z.string().min(1)).default(['user']),
      roles: z.record(z.string(), z.array(z.number().int().positive())).default({}),
      permissions: z.record(z.string(), z.array(z.string().min(1))).default({}),
      /** `config`: roles from config only. `db`: also the rows of `telegram_roles` and the `/grant` commands. */
      provider: z.enum(['config', 'db']).default('config'),
      /** The role that may run `/grant`, `/revoke` and `/roles`. */
      adminRole: z.string().min(1).default('superadmin'),
      /** The roles that `/grant` may give. */
      grantable: z.array(z.string().min(1)).default([]),
      /** What a refused tap, wizard step or screen shows: the denied text (`reply`) or nothing (`silent`). */
      refusals: z.enum(['reply', 'silent']).default('reply'),
    })
    .default({ defaultRoles: ['user'], roles: {}, permissions: {}, provider: 'config', adminRole: 'superadmin', grantable: [], refusals: 'reply' }),
  /**
   * The managed bot manager. With `enabled`, a manager bot keeps a pool of managed bots and leases
   * them to owners, and each managed bot runs the leased bot feature. `miniAppUrl` is the Mini App
   * that a leased bot opens. `sync` reads `getMe` of each managed bot on its cron.
   */
  managed: z
    .strictObject({
      enabled: z.boolean().default(false),
      miniAppUrl: z.url().optional(),
      menuText: profileText.default('Open'),
      sync: z
        .strictObject({
          enabled: z.boolean().default(true),
          cron: z.string().min(1).default('0 */6 * * *'),
        })
        .prefault({}),
    })
    .prefault({}),
  /** The profile of each `db` and `managed` bot, set when the registry adds or adopts one. */
  dbBots: z.strictObject({ profile: profileConfig }).default({ profile: {} }),
  /** With `track`, `my_chat_member` writes the groups and channels of each bot to `telegram_chats`. */
  chats: z.strictObject({ track: z.boolean().default(false) }).default({ track: false }),
  /** One-time deep links. With `start`, `/start <token>` in a private chat spends a token. */
  links: z
    .strictObject({
      start: z.boolean().default(false),
      ttlMs: z.number().int().positive().default(30 * 60_000),
    })
    .default({ start: false, ttlMs: 30 * 60_000 }),
  /** The reach probe (job `telegram.reach_probe`). Off by default. */
  reach: z
    .strictObject({
      enabled: z.boolean().default(false),
      cron: z.string().min(1).default('* * * * *'),
      batch: z.number().int().positive().default(100),
    })
    .default({ enabled: false, cron: '* * * * *', batch: 100 }),
  /** Update id dedupe: `db` (queue_inbound) or `memory`. Default: `db` when the db module is bound. */
  dedupe: z.enum(['db', 'memory']).optional(),
  /**
   * The bot users table (`telegram.users`). With `track`, the runtime writes a row per bot and user
   * of a private chat. The notify recipient resolver reads the table.
   */
  users: z.strictObject({ track: z.boolean().default(false) }).default({ track: false }),
  /**
   * The account fold hook. When two users merge, a user with a Telegram identity
   * (a `telegram.users` row that names the user) adds `identityWeight` to its keeper weight. `0`
   * gives no weight.
   */
  accounts: z.strictObject({ identityWeight: z.number().int().min(0).default(10) }).default({ identityWeight: 10 }),
  miniapp: z
    .strictObject({
      maxAgeSec: z.number().int().min(0).default(86_400),
      futureSkewSec: z.number().int().min(0).default(60),
    })
    .default({ maxAgeSec: 86_400, futureSkewSec: 60 }),
  /**
   * The command menu and profile syncs. `hashTtlMs`: how long a stored sync hash lives; a lost hash
   * costs one more Bot API call. `releaseTtlMs`: how long the record of a release menu sync lives.
   */
  menu: z
    .strictObject({
      hashTtlMs: z.number().int().positive().default(HASH_TTL_MS),
      releaseTtlMs: z.number().int().positive().default(RECORD_TTL_MS),
    })
    .prefault({}),
  /** The lifetime of a `confirm` dialog without its own `ttlMs`. */
  confirm: z.strictObject({ ttlMs: z.number().int().positive().default(CONFIRM_TTL_MS) }).prefault({}),
  /** The lifetime of a wizard session without its own `ttlMs`. */
  wizards: z.strictObject({ ttlMs: z.number().int().positive().default(DEFAULT_WIZARD_TTL_MS) }).prefault({}),
  /** The ms between the animation edits of a `loader` without its own `cadenceMs`. */
  loader: z.strictObject({ cadenceMs: z.number().int().positive().default(DEFAULT_CADENCE_MS) }).prefault({}),
  /** The mute window of a repeated alert of `AdminAlertSink`. Pass it as `windowMs`. */
  alerts: z.strictObject({ windowMs: z.number().int().positive().default(DEFAULT_WINDOW_MS) }).prefault({}),
});

export type TelegramConfig = z.infer<typeof telegramConfig>;
export type StaticBotConfig = z.infer<typeof staticBotConfig>;
