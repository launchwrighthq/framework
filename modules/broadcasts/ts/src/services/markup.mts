// Markup tokens: `{key}` in the words of a campaign, filled per reader when a page job writes the
// rows. A product registers each token with the values of a page of readers, so one query serves
// one page. The composer lists the tokens and shows each example in the preview.
import type { Db } from '@launchwrighthq/db';
import { escapeHtml, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Message } from './words.mts';

export interface MarkupToken {
  /** The name between the braces: `{firstName}`. */
  key: string;
  label: string;
  /** The value of the preview. */
  example: string;
  /** The value of each reader by user id. A reader without a value gets `fallback`. */
  values(ctx: { db: Db; tenantId: string; userIds: readonly string[] }): Promise<Map<string, string>>;
  /** Default: the empty text. */
  fallback?: string;
}

/** A token as the composer lists it. */
export interface MarkupTokenView {
  key: string;
  label: string;
  example: string;
}

const KEY = /^[a-z][a-zA-Z0-9]{0,39}$/;
const IN_TEXT = /\{([a-z][a-zA-Z0-9]{0,39})\}/g;

/** Checks a token and gives it back. Throws `broadcasts.markup.invalid` for a bad key. */
export function defineMarkupToken(t: MarkupToken): MarkupToken {
  if (!KEY.test(t.key)) throw new LaunchwrightError('broadcasts.markup.invalid', `Markup token "${t.key}" is not a camel case name of 40 characters at most.`, { context: { key: t.key } });
  return t;
}


/** The message with each known `{key}` replaced. The HTML body gets the escaped value. The link stays as it is. */
function fillMessage(m: Message, value: (key: string) => string | undefined): Message {
  const plain = (s: string): string => s.replace(IN_TEXT, (all, key: string) => value(key) ?? all);
  const html = (s: string): string => s.replace(IN_TEXT, (all, key: string) => {
    const v = value(key);
    return v === undefined ? all : escapeHtml(v);
  });
  return {
    ...m,
    ...(m.title !== undefined ? { title: plain(m.title) } : {}),
    text: plain(m.text),
    ...(m.html !== undefined ? { html: html(m.html) } : {}),
    ...(m.action !== undefined ? { action: { ...m.action, label: plain(m.action.label) } } : {}),
  };
}

const textsOf = (m: Message): string[] => [m.title ?? '', m.text, m.html ?? '', m.action?.label ?? ''];

/** The markup tokens of the app (token `BROADCAST_MARKUP`). */
export class MarkupRegistry {
  private readonly tokens = new Map<string, MarkupToken>();

  /** Adds a token. A second token with a known key throws `broadcasts.markup.exists`. */
  register(token: MarkupToken): this {
    defineMarkupToken(token);
    if (this.tokens.has(token.key)) throw new LaunchwrightError('broadcasts.markup.exists', `A markup token "${token.key}" is registered already.`, { context: { key: token.key } });
    this.tokens.set(token.key, token);
    return this;
  }

  list(): MarkupTokenView[] {
    return [...this.tokens.values()].map((t) => ({ key: t.key, label: t.label, example: t.example }));
  }

  /** The registered keys that the messages use. */
  keysIn(messages: readonly Message[]): string[] {
    const found = new Set<string>();
    for (const m of messages) for (const text of textsOf(m)) for (const match of text.matchAll(IN_TEXT)) if (this.tokens.has(match[1] as string)) found.add(match[1] as string);
    return [...found];
  }

  /** The message with the example of each token: the preview. */
  example(m: Message): Message {
    return fillMessage(m, (key) => this.tokens.get(key)?.example);
  }

  /** The message of each reader with the values of each token, read once for the page. */
  async fill(db: Db, tenantId: string, people: ReadonlyArray<{ userId: string; message: Message }>): Promise<Message[]> {
    const keys = this.keysIn(people.map((p) => p.message));
    if (keys.length === 0) return people.map((p) => p.message);
    const userIds = people.map((p) => p.userId);
    const values = new Map<string, Map<string, string>>();
    for (const key of keys) values.set(key, await (this.tokens.get(key) as MarkupToken).values({ db, tenantId, userIds }));
    return people.map((p) => fillMessage(p.message, (key) => {
      const token = this.tokens.get(key);
      if (token === undefined) return undefined;
      return values.get(key)?.get(p.userId) ?? token.fallback ?? '';
    }));
  }
}
