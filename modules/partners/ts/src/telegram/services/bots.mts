// The custom bots of `partners` on the managed bot manager of `telegram`: the port that the bot
// services call, the lease owner `partner`, and the check of who may own a managed bot.
import { DB } from '@launchwrighthq/db';
import { type App, type Container, LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';
import { providerRequest } from '@launchwrighthq/kernel/fetch';
import { RBAC } from '@launchwrighthq/rbac';
import { TELEGRAM_BOTS, TELEGRAM_FETCH, TELEGRAM_MANAGED, TELEGRAM_MANAGED_HOOKS } from '@launchwrighthq/telegram';
import { TelegramApiError } from '@launchwrighthq/telegram/bot-api';
import { BOTFATHER_ROWS, checklistFor } from '@launchwrighthq/telegram/bots';
import { bots } from '@launchwrighthq/telegram/schema';
import { eq } from 'drizzle-orm';
import { partnerLeaseOwner } from '../../services/bots-lease.mts';
import { type BotManagerPort, type ChecklistRow, managerPort, type UsernameOnTelegram } from '../../services/bots-manager.mts';
import { PARTNER_BRAND_ARTS } from '../../services/bots-arts.mts';
import { BotAvatarSource, type JpegEncoder } from '../../services/bots-avatar.mts';
import { PARTNER_BOT_ART, PARTNER_BOT_AVATAR, PARTNER_BOT_LEASES, PARTNER_BOT_MANAGER } from '../../services/bots-setup.mts';
import { PARTNER_ACCOUNTS } from '../../tokens.mts';

/** The leaf that a Telegram account's app user must hold to own a managed bot. */
export const BOT_OWNER_LEAF = 'partners.bots';

type PageFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface PartnerBotsOptions {
  /** The BotFather rows of the checklist of a partner bot: row key to on or off. */
  checklist?: Readonly<Record<string, boolean>>;
  /** The fetch of the `t.me` page check and of the brand arts. Default: `TELEGRAM_FETCH` when bound, else the global fetch. */
  fetch?: PageFetch;
}

const DEFAULT_CHECKLIST: Readonly<Record<string, boolean>> = { mainMiniApp: true, groups: false, inlineMode: false };
const RENDERER_PEER = '@launchwrighthq/renderer';

/** The square JPEG of `renderer` when it is installed. It loads once, at the first profile photo. */
function jpegOfRenderer(): () => Promise<JpegEncoder | undefined> {
  let loaded: Promise<JpegEncoder | undefined> | undefined;
  return () => (loaded ??= optionalPeer<{ squareJpeg: JpegEncoder }>(RENDERER_PEER, () => import(/* @vite-ignore */ RENDERER_PEER)).then((peer) => peer?.squareJpeg));
}
const PAGE_TIMEOUT_MS = 3_000;

/**
 * What the public page `t.me/<username>` says: a held name draws its holder's title, a free one the
 * generic "Contact @name" page with an icon. Any other page gives `unknown`.
 */
export function readUsernamePage(html: string, username: string): UsernameOnTelegram {
  if (html.includes('class="tgme_page_title"')) return 'taken';
  const title = /<meta property="og:title" content="([^"]*)"/.exec(html)?.[1];
  const generic = title?.toLowerCase() === `telegram: contact @${username.toLowerCase()}`;
  return generic && html.includes('class="tgme_page_icon"') ? 'free' : 'unknown';
}

/** The answer of the `t.me` page, `unknown` when Telegram does not answer 200. */
async function askUsernamePage(fetch: PageFetch, username: string): Promise<UsernameOnTelegram> {
  try {
    const res = await providerRequest(fetch, {
      req: { url: `https://t.me/${encodeURIComponent(username)}` },
      area: 'partners.bot.username',
      supplier: 'Telegram',
      what: 'the username page',
      accept: 'text/html',
      expect: 'text',
      timeoutMs: PAGE_TIMEOUT_MS,
    });
    return readUsernamePage(String(res.body), username);
  } catch (error) {
    // A page that does not answer leaves the name unchecked; the reviewer sees `unknown`.
    if (error instanceof LaunchwrightError && error.code.startsWith('partners.bot.username.')) return 'unknown';
    throw error;
  }
}

const fetchOf = (c: Container, opts: PartnerBotsOptions): PageFetch => opts.fetch ?? (c.has(TELEGRAM_FETCH) ? (c.get(TELEGRAM_FETCH) as PageFetch) : (url, init) => globalThis.fetch(url, init));

/** The reads of `telegram` that the port gives beside the manager. */
function extrasOf(c: Container, opts: PartnerBotsOptions): Pick<BotManagerPort, 'creationLink' | 'usernameOnTelegram' | 'username' | 'checklist' | 'telegramIdOf'> {
  const want = opts.checklist ?? DEFAULT_CHECKLIST;
  const fetch = fetchOf(c, opts);
  return {
    async creationLink(leaseId) {
      const manager = c.get(TELEGRAM_MANAGED);
      const lease = await manager.leases.get(leaseId);
      if (lease === undefined) throw new LaunchwrightError('partners.bot.lease_missing', `Lease ${leaseId} does not exist.`, { context: { leaseId } });
      return manager.creationLink(lease);
    },
    usernameOnTelegram: (username) => askUsernamePage(fetch, username),
    async username(botId, opts) {
      const [row] = await (opts?.tx ?? c.get(DB)).select({ username: bots.username }).from(bots).where(eq(bots.botId, botId));
      return row?.username ?? null;
    },
    async checklist(botId): Promise<ChecklistRow[]> {
      try {
        const me = await (await c.get(TELEGRAM_BOTS).api(botId)).getMe();
        return checklistFor(me, want).map((r) => ({ key: r.key, label: r.label, path: r.path, status: r.status }));
      } catch (error) {
        // Telegram did not answer: every row shows `unknown`, and the page offers a reload.
        if (!(error instanceof TelegramApiError)) throw error;
        return BOTFATHER_ROWS.filter((r) => want[r.key] !== undefined).map((r) => ({ key: r.key, label: r.label, path: r.path.join(' > '), status: 'unknown' }));
      }
    },
    telegramIdOf: (tenantId, userId) => c.get(PARTNER_ACCOUNTS).telegramIdOf(tenantId, userId),
  };
}

/**
 * Ties the custom bots of `partners` to the managed bot manager of `telegram`. Call it in the
 * `register()` of an app provider that requires `partners` and `telegram`, with config
 * `telegram.managed.enabled`. It binds `PARTNER_BOT_MANAGER` and `PARTNER_BOT_AVATAR`, registers
 * the lease owner `partner`, and sets the `allowedOwner` hook: a Telegram account may own a managed
 * bot when its app user holds `partners.bots`.
 */
export function partnerBotsTelegram(app: App, opts: PartnerBotsOptions = {}): void {
  app.singleton(PARTNER_BOT_MANAGER, (c) => managerPort(c.get(TELEGRAM_MANAGED), extrasOf(c, opts)));
  app.singleton(
    PARTNER_BOT_AVATAR,
    (c) =>
      new BotAvatarSource({
        arts: () => c.get(PARTNER_BRAND_ARTS),
        store: () => (c.has(PARTNER_BOT_ART) ? c.get(PARTNER_BOT_ART) : undefined),
        fetch: fetchOf(c, opts),
        jpeg: jpegOfRenderer(),
      }),
  );
  const hooks = app.get(TELEGRAM_MANAGED_HOOKS);
  hooks.registerOwner(partnerLeaseOwner(() => app.get(PARTNER_BOT_LEASES)));
  hooks.configure({
    async allowedOwner({ tenantId, userId }) {
      const appUser = await app.get(PARTNER_ACCOUNTS).telegramUser(tenantId, userId);
      return appUser !== null && (await app.get(RBAC).permissionsOf(appUser, tenantId)).has(BOT_OWNER_LEAF);
    },
  });
}
