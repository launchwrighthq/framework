// The product extension of the `audience` module: one source rule, one language column and the
// page resolver. `launchwright.config.ts` passes them as `audience.sources`,
// `audience.languageColumns` and `audience.pageEntity`.
import type { LanguageReader, PageResolver, SourceInput } from '@launchwrighthq/audience';
import { sql } from '@launchwrighthq/db';

/** The UTM source of a shared note link, for example `?utm_source=note-share`. */
export const NOTE_SHARE = 'note-share';

/** A visitor that came from a shared note link: source `note-share`, channel the medium of the link. */
export const noteShareRule = {
  name: 'note-share',
  source: NOTE_SHARE,
  channel: 'link',
  match: (input: SourceInput): string | boolean => (input.utmSource === NOTE_SHARE ? (input.utmMedium ?? true) : false),
};

/**
 * The locale of each user in the brand bot (`telegram.users.locale`), for the language column `bot`.
 * The import is dynamic, so a server without `telegram` bundles no file of it.
 */
export const botLanguage: LanguageReader = async ({ db, tenantIds }) => {
  const { botUsers } = await import('@launchwrighthq/telegram/schema');
  const rows = await db
    .select({ userId: botUsers.userId, tenantId: botUsers.tenantId, value: botUsers.locale })
    .from(botUsers)
    .where(sql`${botUsers.userId} is not null`);
  const inScope = (tenantId: string): boolean => tenantIds === null || tenantIds.includes(tenantId);
  return rows.flatMap((r) => (r.userId === null || !inScope(r.tenantId) ? [] : [{ userId: r.userId, tenantId: r.tenantId, value: r.value }]));
};

export const botLanguageColumn = { key: 'bot', label: 'Bot', read: botLanguage, fallback: 'interface' };

const NOTE_PATH = /^\/notes\/([0-9a-f-]{36})\/?$/;

/** A page `/notes/<id>` is the note `<id>`; its console page is `/notes?id=<id>`. */
export const notePage: PageResolver = (url) => {
  const id = NOTE_PATH.exec(new URL(url, 'https://playground.test').pathname)?.[1];
  return id === undefined ? null : { id, title: `Note ${id.slice(0, 8)}`, href: `/notes?id=${id}` };
};

export const notePages = { label: 'Notes', resolve: notePage };
