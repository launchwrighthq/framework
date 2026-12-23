// Stateless pagination: `paginate` is a pure slice, and `mountPager`
// gives a feature a page-tap action that edits the message in place to another page. The page
// number rides in the callback data, so no store holds the position. The handler clamps the page to
// the real range, so a forged page cannot read past the ends.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { AccessRule } from './access.mts';
import type { TgContext } from './context.mts';
import type { ActionDef } from './feature.mts';
import { type ButtonSpec, pager } from './keyboard.mts';
import type { ParseMode } from './types.mts';

/** One page of a list: the slice, the clamped page, the page count and the total. */
export interface Slice<T> {
  items: T[];
  page: number;
  pages: number;
  perPage: number;
  total: number;
}

/** The pure slice of `items` for a one-based `page` of `perPage`. Clamps the page to the real range. */
export function paginate<T>(items: readonly T[], page: number, perPage: number): Slice<T> {
  if (!Number.isInteger(perPage) || perPage < 1) {
    throw new LaunchwrightError('telegram.pager.invalid', `perPage must be a positive integer, not ${String(perPage)}.`);
  }
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const clamped = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const start = (clamped - 1) * perPage;
  return { items: items.slice(start, start + perPage), page: clamped, pages, perPage, total };
}

export interface PagerDef<T> {
  /** The page-tap route, `<namespace>:<action>`. The page number is its last argument. */
  route: string;
  /** Items per page. */
  perPage: number;
  /** Loads every item for the actor. Called on open and on each page tap. */
  load: (ctx: TgContext) => Promise<readonly T[]> | readonly T[];
  /** The message text of one page. */
  render: (slice: Slice<T>, ctx: TgContext) => string;
  /** The parse mode of the page text. `render` escapes the values in it. Default: plain text. */
  parseMode?: ParseMode;
  /** Button rows above the pager row. */
  rows?: (slice: Slice<T>, ctx: TgContext) => readonly (readonly ButtonSpec[])[];
  /** A rule that gates the page tap. */
  access?: AccessRule;
}

/** A mounted pager: the action to add to a feature, and `open` to show the first page. */
export interface PagerMount {
  actions: Record<string, ActionDef>;
  open: (ctx: TgContext, page?: number) => Promise<void>;
}

/**
 * Mounts a pager on a feature. Spread `mount.actions` into the feature's `actions`, and call
 * `mount.open(ctx)` to show the first page. A page tap edits the same message to the new page.
 */
export function mountPager<T>(def: PagerDef<T>): PagerMount {
  const draw = async (ctx: TgContext, page: number, mode: 'send' | 'edit'): Promise<void> => {
    const slice = paginate(await def.load(ctx), page, def.perPage);
    const above = def.rows?.(slice, ctx) ?? [];
    const row = pager(def.route, slice.page, slice.pages);
    const keyboard = [...above, ...(row.length > 0 ? [row] : [])];
    const text = def.render(slice, ctx);
    const extra = { ...(keyboard.length > 0 ? { keyboard } : {}), ...(def.parseMode ? { parse_mode: def.parseMode } : {}) };
    if (mode === 'edit') await ctx.edit(text, extra);
    else await ctx.reply(text, extra);
  };
  return {
    actions: {
      [def.route]: {
        ...(def.access !== undefined ? { access: def.access } : {}),
        run: async (ctx: TgContext) => {
          const page = Number(ctx.callback?.args.at(-1) ?? 1);
          await draw(ctx, page, 'edit');
        },
      },
    },
    open: (ctx: TgContext, page = 1) => draw(ctx, page, 'send'),
  };
}
