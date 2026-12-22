// The Content now providers of the product: what the online users of a partner are on, such as the
// item each one plays. A product registers one provider per content kind in `CONTENT_NOW` after
// `partnersProvider`, so no module holds a product word. The Realtime page shows the rows.
import { asTenant, type Db } from '@launchwrighthq/db';
import { LaunchwrightError, token } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';

/** One online user: the id and the meta of the last presence beat. */
export interface OnlineUser {
  userId: string;
  meta: Record<string, unknown>;
}

/** One item that online users are on, with the count of those users. */
export interface ContentNowItem {
  /** The key of the item in the product, such as its id. */
  key: string;
  title: string;
  /** An image address, or null. */
  art: string | null;
  count: number;
}

export interface ContentNowProvider {
  /** The content kind, such as the kind of a content target. */
  readonly name: string;
  readonly label: string;
  /** The items that these users are on now. A user on no item of this kind is absent. */
  now(ctx: { db: Db; tenantId: string; users: readonly OnlineUser[] }): Promise<ContentNowItem[]>;
}

/** A row of Content now: an item with its kind. */
export interface ContentNowRow extends ContentNowItem {
  kind: string;
  kindLabel: string;
}

/** The Content now providers of the product. */
export const CONTENT_NOW = token<NamedRegistry<ContentNowProvider>>('partners.content-now');

/** The rows that the most users are on first, across every provider, `limit` at most. */
export async function contentNowOf(registry: NamedRegistry<ContentNowProvider>, ctx: { db: Db; tenantId: string; users: readonly OnlineUser[] }, limit: number): Promise<ContentNowRow[]> {
  if (ctx.users.length === 0) return [];
  const lists = await Promise.all(
    registry.list().map(async (provider) => {
      try {
        const items = await asTenant(ctx.tenantId, () => provider.now(ctx));
        return items.filter((i) => Number.isInteger(i.count) && i.count > 0).map((i) => ({ ...i, kind: provider.name, kindLabel: provider.label }));
      } catch (err) {
        throw new LaunchwrightError('partners.content_now.failed', `The Content now provider "${provider.name}" failed.`, { context: { provider: provider.name }, cause: err });
      }
    }),
  );
  return lists
    .flat()
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title) || a.key.localeCompare(b.key))
    .slice(0, limit);
}
