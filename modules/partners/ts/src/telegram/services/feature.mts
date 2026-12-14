// The bot commands of `partners`. The operator commands need the bot permission `partners.read` or
// `partners.write` (config `telegram.access`); `/partner_login` answers an owner or a live member
// of an active partner, and says nothing to anyone else.
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { button, defineFeature, type FeatureDef, type TgContext } from '@launchwrighthq/telegram';
import type { PartnerListRow } from '../../services/partners.mts';
import { PARTNER_LINK_KINDS, PARTNER_LINKS } from '../../services/sign-in.mts';
import { ADD_WIZARD, addWizard } from './add-wizard.mts';
import type { BotDeps } from './deps.mts';
import { documentationText, listText, loginText, statusText } from './texts.mts';

/** The route of the confirm button of `/partner_remove`. */
export const REMOVE_ACTION = 'partners:remove';
/** The rows of `/partners`. The console lists the rest. */
export const LIST_LIMIT = 30;

const READ = { permission: 'partners.read', chats: ['private'] } as const;
const WRITE = { permission: 'partners.write', chats: ['private'] } as const;

const tenantOf = (ctx: TgContext): string => ctx.bot.tenantId ?? DEFAULT_TENANT_ID;
const slugArg = (ctx: TgContext): string => (ctx.command?.args ?? '').trim().split(/\s+/)[0] ?? '';

export interface PartnersFeatureOptions {
  /** The bots that run the commands, by feature key. Default: every bot. */
  bots?: readonly string[];
}

export function partnersFeature(deps: BotDeps, opts: PartnersFeatureOptions = {}): FeatureDef {
  /** The partner of a slug with its owner and members, or null. `removed` also finds a removed one. */
  const find = async (ctx: TgContext, slug: string, removed = false): Promise<PartnerListRow | null> => {
    const page = await deps.partners().page(tenantOf(ctx), { state: removed ? 'all' : 'live', q: slug, page: 1, pageSize: 50 });
    return page.rows.find((p) => p.slug === slug) ?? null;
  };
  const withSlug = (usage: string, run: (ctx: TgContext, p: PartnerListRow) => Promise<void>, removed = false) => async (ctx: TgContext) => {
    const slug = slugArg(ctx);
    if (slug === '') return void (await ctx.reply(`Usage: ${usage}`));
    const p = await find(ctx, slug, removed);
    if (p === null) return void (await ctx.reply(`No partner with slug ${slug}.`));
    await run(ctx, p);
  };
  const operator = (ctx: TgContext) => deps.operator(tenantOf(ctx), ctx.bot.id, ctx.from?.id);
  const setActive = (active: boolean) =>
    withSlug(`/partner_${active ? 'on' : 'off'} <slug>`, async (ctx, p) => {
      await deps.partners().setActive(p.tenantId, p.id, { active }, await operator(ctx));
      await ctx.reply(`${p.slug} is now ${active ? 'active' : 'inactive'}.${active ? '' : ' Its owner and members lost the console at once.'}`);
    });

  return defineFeature({
    name: 'partners',
    ...(opts.bots !== undefined ? { bots: opts.bots } : {}),
    commands: {
      partners: {
        access: READ,
        async run(ctx) {
          const page = await deps.partners().page(tenantOf(ctx), { state: 'live', page: 1, pageSize: LIST_LIMIT });
          await ctx.reply(listText(page.rows, page.total));
        },
      },
      partner_add: {
        access: WRITE,
        run: (ctx) => ctx.startWizard(ADD_WIZARD, { tenantId: tenantOf(ctx), botId: ctx.bot.id }),
      },
      partner_remove: {
        access: WRITE,
        run: withSlug('/partner_remove <slug>', async (ctx, p) => {
          const text = `Remove the partner ${p.slug}? The owner and its ${p.members} members lose the console at once. The row stays as history, and the slug and the owner are free again.`;
          await ctx.reply(text, { keyboard: [[button.action('Remove the partner', REMOVE_ACTION, p.id)]] });
        }),
      },
      partner_on: { access: WRITE, run: setActive(true) },
      partner_off: { access: WRITE, run: setActive(false) },
      partner_status: { access: READ, run: withSlug('/partner_status <slug>', async (ctx, p) => void (await ctx.reply(statusText(p))), true) },
      partner_documentation: {
        access: READ,
        async run(ctx) {
          const slug = slugArg(ctx);
          if (slug === '' || slug === '-') return void (await ctx.reply(documentationText(deps.consoleHost(), null)));
          const p = await find(ctx, slug);
          if (p === null) return void (await ctx.reply(`No partner with slug ${slug}.`));
          await ctx.reply(documentationText(deps.consoleHost(), p));
        },
      },
      partner_login: {
        access: { chats: ['private'] },
        async run(ctx) {
          const tgId = ctx.from?.id;
          const userId = tgId === undefined ? null : await deps.userOf(tenantOf(ctx), ctx.bot.id, tgId);
          const refused = (reason: string): void => ctx.log?.info('partners.login.refused', { botId: ctx.bot.id, tgUserId: tgId, reason });
          if (userId === null) return refused('no app user');
          try {
            const link = await deps.signIn().forUser(tenantOf(ctx), userId, { rateKey: `telegram:${tgId}` });
            const minutes = Math.round((PARTNER_LINK_KINDS[PARTNER_LINKS.login]?.lifeMs ?? 0) / 60_000);
            await ctx.reply(loginText(link, minutes), link.url === null ? {} : { keyboard: [[{ text: 'Open the partner console', url: link.url }]] });
          } catch (err) {
            if (err instanceof HttpError && err.status === 404) return refused('not a partner');
            if (err instanceof HttpError && err.status === 429) return void (await ctx.reply('Too many console links just now. Try again in a few minutes.'));
            throw err;
          }
        },
      },
    },
    actions: {
      [REMOVE_ACTION]: {
        access: WRITE,
        async run(ctx) {
          const id = ctx.callback?.args[0] ?? '';
          const p = await deps.partners().get(tenantOf(ctx), id);
          if (p === null || p.status === 'removed') return void (await ctx.edit('This partner is removed already.'));
          await deps.partners().remove(p.tenantId, p.id, await operator(ctx));
          await ctx.edit(`${p.slug} is removed. /partner_status ${p.slug} still shows its history.`);
        },
      },
    },
    wizards: [addWizard(deps)],
  });
}
