// The bots of the console: the tenant's bots, one bot with its checklist and webhook, add a bot by
// token, turn a bot off, sync its menu, set its webhook. No answer holds a token.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { pageInput, pageWindow } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { CONFIG, LaunchwrightError, projectRoot, z } from '@launchwrighthq/kernel';
import { BOTFATHER_ROWS } from '../../bots/services/checklist.mts';
import { type BotInspection, inspectBot } from '../../bots/services/inspect.mts';
import type { RegisteredBot } from '../../bots/services/registry.mts';
import { configReceipts } from '../../bots/services/setup/wanted.mts';
import type { TelegramConfig } from '../../config.mts';
import { botIdOfToken } from '../../engine/services/api.mts';
import { TELEGRAM, TELEGRAM_BOTS, TELEGRAM_MENU, TELEGRAM_PROFILE } from '../../tokens.mts';
import { refused } from '../services/refusals.mts';

export const botSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  username: z.string().nullable(),
  /** `static` and `manager` come from config; `db` and `managed` are rows of `telegram_bots`. */
  kind: z.string(),
  transport: z.enum(['webhook', 'polling']),
  source: z.enum(['config', 'db']),
  state: z.enum(['active', 'disabled']),
});
export type BotView = z.infer<typeof botSchema>;

export const checklistItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  path: z.string(),
  want: z.boolean(),
  actual: z.boolean().nullable(),
  status: z.enum(['done', 'todo', 'manual']),
});

export const botDetailSchema = botSchema.extend({
  /** The BotFather rows of config `telegram.bots.<name>.checklist`. Empty for a database bot. */
  checklist: z.array(checklistItemSchema),
  unknownChecklistKeys: z.array(z.string()),
  /** The webhook as Telegram reports it. Null for a disabled bot or when Telegram did not answer. */
  webhook: z
    .object({
      url: z.string(),
      expectedUrl: z.string().nullable(),
      /** A webhook bot points at its URL; a polling bot has no webhook. */
      ok: z.boolean(),
      pendingUpdateCount: z.number().int(),
      lastErrorMessage: z.string().nullable(),
      lastErrorAt: z.string().nullable(),
    })
    .nullable(),
  /** Why a part of the state is missing: Telegram refused the token, or the setup receipt is broken. */
  remoteError: z.string().nullable(),
});
export type BotDetailView = z.infer<typeof botDetailSchema>;

export const syncResultSchema = z.object({ scope: z.string(), language: z.string(), action: z.enum(['set', 'deleted', 'unchanged', 'failed']), error: z.string().optional() });

export function botView(bot: RegisteredBot): BotView {
  return { id: bot.id, name: bot.name, username: bot.username ?? null, kind: bot.kind, transport: bot.transport, source: bot.source, state: bot.active ? 'active' : 'disabled' };
}

function settings(ctx: RequestContext): TelegramConfig {
  return ctx.get(CONFIG).section<TelegramConfig>('telegram');
}

/** The bot of the actor's tenant, or 404. */
async function tenantBot(ctx: RequestContext, id: number): Promise<RegisteredBot> {
  const bot = await ctx.get(TELEGRAM_BOTS).find(id);
  if (bot === undefined || bot.tenantId !== rbacActor(ctx).tenantId) throw new HttpError(404, 'telegram.bots.not-found', `No bot ${id} in this tenant`);
  return bot;
}

/** An active bot of the tenant, or 409: a disabled bot has no client. */
async function activeBot(ctx: RequestContext, id: number): Promise<RegisteredBot> {
  const bot = await tenantBot(ctx, id);
  if (!bot.active) throw new HttpError(409, 'telegram.bots.disabled', `Bot ${bot.name} is disabled`);
  return bot;
}

/** `read` that gives no states for a broken receipt and hands its message to `broken`: the state of Telegram still shows. */
const tolerant =
  (read: ReturnType<typeof configReceipts>, broken: (message: string) => void): ReturnType<typeof configReceipts> =>
  async (username) => {
    try {
      return await read(username);
    } catch (err) {
      if (!(err instanceof LaunchwrightError) || err.code !== 'telegram.setup.receipt') throw err;
      broken(err.message);
      return {};
    }
  };

async function detail(ctx: RequestContext, bot: RegisteredBot): Promise<BotDetailView> {
  const base = { ...botView(bot), checklist: [], unknownChecklistKeys: [], webhook: null, remoteError: null };
  if (!bot.active) return base;
  const cfg = settings(ctx);
  const want = bot.source === 'config' ? (cfg.bots[bot.name]?.checklist ?? {}) : {};
  let seen: BotInspection;
  const receiptErrors: string[] = [];
  try {
    const place = { root: projectRoot(process.cwd()), env: ctx.get(CONFIG).env };
    const receipts = bot.source === 'config' ? tolerant(configReceipts(cfg, bot.name, place), (message) => receiptErrors.push(message)) : undefined;
    seen = await inspectBot(await ctx.get(TELEGRAM_BOTS).api(bot.id), want, BOTFATHER_ROWS, receipts);
  } catch (err) {
    // Telegram or the vault refused: the page shows why, and the rest of the bot.
    if (err instanceof LaunchwrightError && err.code.startsWith('telegram.')) return { ...base, remoteError: err.message };
    throw err;
  }
  const expectedUrl = bot.transport === 'webhook' && cfg.webhook.baseUrl ? ctx.get(TELEGRAM).webhookUrl(bot) : null;
  const info = seen.webhook;
  return {
    ...base,
    remoteError: receiptErrors[0] ?? null,
    username: seen.me.username ?? base.username,
    checklist: seen.checklist.map((c) => ({ key: c.key, label: c.label, path: c.path, want: c.want, actual: c.actual ?? null, status: c.status })),
    unknownChecklistKeys: seen.unknownKeys,
    webhook: {
      url: info.url,
      expectedUrl,
      ok: bot.transport === 'polling' ? info.url === '' : info.url !== '' && info.url === expectedUrl,
      pendingUpdateCount: info.pending_update_count,
      lastErrorMessage: info.last_error_message ?? null,
      lastErrorAt: info.last_error_date === undefined ? null : new Date(info.last_error_date * 1000).toISOString(),
    },
  };
}

const idInput = z.object({ id: z.number().int().positive() });

/** The bots of the tenant, config bots first. No Telegram call: `GET /bots/:id` reads Telegram. */
export const listBots = endpoint({
  summary: 'List the Telegram bots of the tenant',
  tags: ['console'],
  input: pageInput(),
  output: z.object({ rows: z.array(botSchema), total: z.number().int() }),
  permission: 'telegram.bots.read',
  async handle({ input, ctx }) {
    const all = await ctx.get(TELEGRAM_BOTS).forTenant(rbacActor(ctx).tenantId);
    const { limit, offset } = pageWindow(input);
    return { rows: all.slice(offset, offset + limit).map(botView), total: all.length };
  },
});

export const getBot = endpoint({
  summary: 'Read one Telegram bot with its BotFather checklist and its webhook',
  tags: ['console'],
  input: idInput,
  output: botDetailSchema,
  permission: 'telegram.bots.read',
  async handle({ input, ctx }) {
    return detail(ctx, await tenantBot(ctx, input.id));
  },
});

/**
 * Adds a bot by token, or turns a disabled database bot on again. `getMe` checks the token; the
 * token vault keeps it. The answer and the audit row hold no token.
 */
export const addBot = endpoint({
  summary: 'Add a Telegram bot by token',
  tags: ['console'],
  input: z.object({
    token: z.string().trim().regex(/^\d+:[A-Za-z0-9_-]{20,}$/, 'A bot token is "<bot id>:<secret>"'),
    name: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_-]{0,63}$/, 'A name is lower case letters, digits, "_" and "-"'),
    transport: z.enum(['webhook', 'polling']).default('webhook'),
  }),
  output: botSchema,
  permission: 'telegram.bots.write',
  audit: { action: 'telegram.bots.add', entity: 'telegram.bot', entityId: (_input, result) => String(result.id) },
  async handle({ input, ctx }) {
    const tenantId = rbacActor(ctx).tenantId;
    const registry = ctx.get(TELEGRAM_BOTS);
    const known = await registry.find(botIdOfToken(input.token));
    if (known !== undefined && (known.source === 'config' || known.tenantId !== tenantId)) {
      throw new HttpError(409, 'telegram.bots.taken', 'This bot is in config or in another tenant');
    }
    const added = await refused(() => registry.add({ token: input.token, name: input.name, tenantId, transport: input.transport }));
    return botView({ ...added, tenantId, active: true, source: 'db' });
  },
});

/** Turns a database bot off: its webhook answers 404. A config bot stays: change config instead. */
export const disableBot = endpoint({
  summary: 'Turn a Telegram bot off',
  tags: ['console'],
  input: idInput,
  output: botSchema,
  permission: 'telegram.bots.write',
  audit: {
    action: 'telegram.bots.disable',
    entity: 'telegram.bot',
    entityId: (input) => String(input.id),
    before: async (input, ctx) => botView(await tenantBot(ctx, input.id)),
  },
  async handle({ input, ctx }) {
    const bot = await tenantBot(ctx, input.id);
    if (bot.source === 'config') throw new HttpError(409, 'telegram.bots.static', `Bot ${bot.name} comes from config; remove it from config telegram.bots`);
    await refused(() => ctx.get(TELEGRAM_BOTS).deactivate(bot.id));
    return botView({ ...bot, active: false });
  },
});

/** Syncs the command menu of a bot, and the profile of a config bot (`lw tg menu sync`). */
export const syncBotMenu = endpoint({
  summary: 'Sync the command menu and the profile of a Telegram bot',
  tags: ['console'],
  input: idInput.extend({ force: z.boolean().default(false) }),
  output: z.object({ results: z.array(syncResultSchema) }),
  permission: 'telegram.bots.write',
  audit: { action: 'telegram.bots.menu-sync', entity: 'telegram.bot', entityId: (input) => String(input.id) },
  async handle({ input, ctx }) {
    const bot = await activeBot(ctx, input.id);
    const profile = bot.source === 'config' ? settings(ctx).bots[bot.name]?.profile : undefined;
    const results = await refused(async () => {
      const out = await ctx.get(TELEGRAM_MENU).sync(bot, { force: input.force });
      if (profile && Object.keys(profile).length > 0) out.push(...(await ctx.get(TELEGRAM_PROFILE).sync(bot, profile, { force: input.force })));
      return out;
    });
    return { results: results.map((r) => ({ scope: r.scope, language: r.language, action: r.action, ...(r.error !== undefined ? { error: r.error } : {}) })) };
  },
});

/** Sets the webhook of a webhook bot: its URL, its derived secret and its update kinds (`lw tg webhook set`). */
export const setBotWebhook = endpoint({
  summary: 'Set the webhook of a Telegram bot',
  tags: ['console'],
  input: idInput.extend({ dropPendingUpdates: z.boolean().default(false) }),
  output: z.object({ url: z.string(), allowedUpdates: z.array(z.string()) }),
  permission: 'telegram.bots.write',
  audit: { action: 'telegram.bots.webhook-set', entity: 'telegram.bot', entityId: (input) => String(input.id) },
  async handle({ input, ctx }) {
    const bot = await activeBot(ctx, input.id);
    if (bot.transport !== 'webhook') throw new HttpError(409, 'telegram.bots.polling', `Bot ${bot.name} uses polling, not a webhook`);
    return refused(() => ctx.get(TELEGRAM).setWebhook(bot, { dropPendingUpdates: input.dropPendingUpdates }));
  },
});
