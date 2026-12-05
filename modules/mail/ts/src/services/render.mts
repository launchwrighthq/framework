import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml, LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { convert } from 'html-to-text';
import { IntlMessageFormat } from 'intl-messageformat';
import type { MailTemplatesConfig } from '../config.mts';
import type { TemplateMessages } from '../schema.mts';
import { FileTemplates, type TemplateParts, type TemplateVersions } from './templates.mts';

/** The folder of the built-in `default` theme layouts. */
export const BUILTIN_LAYOUTS = fileURLToPath(new URL('../../layouts/default/', import.meta.url));

/** The layout of a template that names none. */
export const DEFAULT_LAYOUT = 'base';

export type TemplateVars = Record<string, unknown>;

export interface RenderedMail {
  subject: string;
  html: string;
  text: string;
}

export interface RenderOptions {
  /** The theme whose layouts to use. Default: config `mail.templates.theme`. */
  theme?: string;
  /** Prefer the override rows of this tenant. */
  tenantId?: string;
}

/** How one render runs: `lenient` (the check) fills a missing message or variable with nothing. */
interface RenderMode {
  theme: string;
  lenient: boolean;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z_][\w.-]*)\s*\}\}/g;
const LAYOUT_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const RTL = new Set(['ar', 'arc', 'dv', 'fa', 'ha', 'he', 'khw', 'ks', 'ku', 'ps', 'sd', 'ur', 'yi']);

/** `pt-BR` gives `pt-BR`, `pt`, then the fallback locale. */
export function localeChain(locale: string, fallback: string): string[] {
  const chain: string[] = [];
  const parts = locale.split('-');
  for (let i = parts.length; i > 0; i--) chain.push(parts.slice(0, i).join('-'));
  chain.push(fallback, fallback.split('-')[0]!);
  return [...new Set(chain.filter(Boolean))];
}

/** `rtl` for a right-to-left language, else `ltr`. */
export function textDirection(locale: string): 'rtl' | 'ltr' {
  return RTL.has(locale.split('-')[0]!.toLowerCase()) ? 'rtl' : 'ltr';
}

function lookupVar(vars: TemplateVars, path: string): unknown {
  let value: unknown = vars;
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** A template after the merge of its override row and its files. */
interface Resolved {
  id: string;
  layout: string;
  body: string;
  text?: string;
  sources: TemplateMessages[];
  /** `file`, or `db:<version>`. */
  origin: string;
}

/**
 * Renders mail templates: MJML layout per theme, MJML body per template, ICU messages per locale.
 *
 * - A message key falls back along the locale chain (`pt-BR`, `pt`, `en`). In each locale the
 *   override row comes before the files.
 * - Placeholders: `{{ t.<key> }}` a message, `{{ v.<path> }}` a variable. Both are HTML-escaped
 *   in MJML and kept as they are in `text.txt`. A layout also has `{{ content }}` (the body),
 *   `{{ subject }}`, `{{ preheader }}`, `{{ locale }}` and `{{ dir }}`.
 * - `subject` is the message `subject`. `text` is `text.txt`, else text made from the HTML.
 */
export class MailRenderer {
  readonly files: FileTemplates;
  private readonly layoutCache = new Map<string, Promise<string | undefined>>();

  constructor(
    readonly config: MailTemplatesConfig,
    private readonly versions?: () => TemplateVersions | undefined,
  ) {
    this.files = new FileTemplates(config.dir, config.cache);
  }

  async render(templateId: string, locale: string, vars: TemplateVars = {}, opts: RenderOptions = {}): Promise<RenderedMail> {
    const t = await this.resolve(templateId, opts.tenantId);
    return this.renderResolved(t, locale, vars, { theme: opts.theme ?? this.config.theme, lenient: false });
  }

  /**
   * Checks a template without real variables: every ICU message parses, and the MJML of layout
   * and body compiles in strict mode. Placeholders become empty. Throws like `render`.
   */
  async check(templateId: string, opts: RenderOptions & { parts?: Partial<TemplateParts> } = {}): Promise<void> {
    const t = opts.parts
      ? this.merge(templateId, await this.files.load(templateId), opts.parts, 'check')
      : await this.resolve(templateId, opts.tenantId);
    for (const source of t.sources) {
      for (const [locale, messages] of Object.entries(source)) {
        for (const [key, message] of Object.entries(messages)) this.parse(templateId, key, message, locale);
      }
    }
    await this.renderResolved(t, this.config.fallbackLocale, {}, { theme: opts.theme ?? this.config.theme, lenient: true });
  }

  /** The sample variables of a template (`preview.json`), or `{}`. */
  async previewVars(templateId: string): Promise<TemplateVars> {
    return (await this.files.load(templateId))?.preview ?? {};
  }

  private async resolve(templateId: string, tenantId?: string): Promise<Resolved> {
    const file = await this.files.load(templateId);
    const store = this.config.overrides ? this.versions?.() : undefined;
    const row = store ? await store.current(templateId, tenantId) : null;
    const override = row
      ? {
          ...(row.layout !== null ? { layout: row.layout } : {}),
          ...(row.body !== null ? { body: row.body } : {}),
          ...(row.text !== null ? { text: row.text } : {}),
          messages: row.messages,
        }
      : undefined;
    return this.merge(templateId, file, override, row ? `db:${row.version}` : 'file');
  }

  private merge(templateId: string, file: TemplateParts | null, override: Partial<TemplateParts> | undefined, origin: string): Resolved {
    const body = override?.body ?? file?.body;
    if (body === undefined) {
      throw new LaunchwrightError('mail.template.unknown', `No mail template "${templateId}": no ${join(this.files.dir, templateId, 'template.mjml')} and no override row.`, {
        context: { templateId },
      });
    }
    const text = override?.text ?? file?.text;
    return {
      id: templateId,
      layout: override?.layout ?? file?.layout ?? DEFAULT_LAYOUT,
      body,
      ...(text !== undefined ? { text } : {}),
      sources: [override?.messages ?? {}, file?.messages ?? {}],
      origin,
    };
  }

  private parse(templateId: string, key: string, message: string, locale: string): IntlMessageFormat {
    try {
      return new IntlMessageFormat(message, locale, undefined, { ignoreTag: true });
    } catch (cause) {
      throw new LaunchwrightError('mail.template.message', `Message "${key}" (${locale}) of template "${templateId}" is not valid ICU.`, {
        cause,
        context: { templateId, key, locale },
      });
    }
  }

  /** The formatted message, or undefined when no locale of the chain has the key. */
  private message(t: Resolved, key: string, chain: string[], vars: TemplateVars, opts: { raw: boolean }): string | undefined {
    for (const locale of chain) {
      for (const source of t.sources) {
        const message = source[locale]?.[key];
        if (message === undefined) continue;
        if (opts.raw) return message;
        try {
          return String(this.parse(t.id, key, message, locale).format(vars as Record<string, string>));
        } catch (cause) {
          if (cause instanceof LaunchwrightError) throw cause;
          throw new LaunchwrightError('mail.template.message', `Message "${key}" (${locale}) of template "${t.id}" cannot be formatted: ${messageOf(cause)}`, {
            cause,
            context: { templateId: t.id, key, locale },
          });
        }
      }
    }
    return undefined;
  }

  private fill(
    t: Resolved,
    source: string,
    where: string,
    chain: string[],
    vars: TemplateVars,
    special: Record<string, string>,
    opts: { escape: boolean; lenient: boolean },
  ): string {
    const esc = opts.escape ? escapeHtml : (s: string) => s;
    return source.replace(PLACEHOLDER, (whole, name: string) => {
      if (Object.hasOwn(special, name)) return name === 'content' ? special[name]! : esc(special[name]!);
      if (name.startsWith('t.')) {
        const value = this.message(t, name.slice(2), chain, vars, { raw: opts.lenient });
        if (value === undefined) {
          if (opts.lenient) return '';
          throw new LaunchwrightError('mail.template.message', `Template "${t.id}" ${where} uses message "${name.slice(2)}", which no locale of ${chain.join(', ')} has.`, {
            context: { templateId: t.id, key: name.slice(2), locale: chain[0] },
          });
        }
        return esc(value);
      }
      if (name.startsWith('v.')) {
        const value = lookupVar(vars, name.slice(2));
        if (value === undefined || value === null || typeof value === 'object') {
          if (opts.lenient) return '';
          throw new LaunchwrightError('mail.template.var', `Template "${t.id}" ${where} needs the variable "${name.slice(2)}" as a string or number.`, {
            context: { templateId: t.id, variable: name.slice(2) },
          });
        }
        return esc(String(value));
      }
      throw new LaunchwrightError('mail.template.placeholder', `Template "${t.id}" ${where} has the unknown placeholder ${whole}. Use {{ t.<key> }} or {{ v.<name> }}.`, {
        context: { templateId: t.id, placeholder: name },
      });
    });
  }

  private async renderResolved(t: Resolved, locale: string, vars: TemplateVars, mode: RenderMode): Promise<RenderedMail> {
    const { theme, lenient } = mode;
    const chain = localeChain(locale, this.config.fallbackLocale);
    const subject = this.message(t, 'subject', chain, vars, { raw: lenient });
    if (subject === undefined && !lenient) {
      throw new LaunchwrightError('mail.template.message', `Template "${t.id}" has no message "subject" in ${chain.join(', ')}.`, {
        context: { templateId: t.id, key: 'subject', locale },
      });
    }
    const special = {
      subject: subject ?? '',
      preheader: this.message(t, 'preheader', chain, vars, { raw: lenient }) ?? '',
      locale,
      dir: textDirection(locale),
    };
    const flags = { escape: true, lenient };
    const content = this.fill(t, t.body, 'body', chain, vars, special, flags);
    const layout = this.fill(t, await this.layout(theme, t.layout), `layout "${t.layout}"`, chain, vars, { ...special, content }, flags);
    // mjml loads on the first render: its import takes about 0.5 s, and most processes that load
    // the mail module never render a template.
    const { default: mjml2html } = await import('mjml');
    let html: string;
    try {
      const out = await mjml2html(layout, { validationLevel: 'strict', ignoreIncludes: true, keepComments: false });
      html = out.html;
    } catch (cause) {
      throw new LaunchwrightError('mail.template.mjml', `Template "${t.id}" (${t.origin}) with layout "${t.layout}" is not valid MJML: ${messageOf(cause).slice(0, 500)}`, {
        cause,
        context: { templateId: t.id, layout: t.layout, origin: t.origin },
      });
    }
    const text =
      t.text !== undefined
        ? this.fill(t, t.text, 'text', chain, vars, special, { escape: false, lenient })
        : convert(html, {
            wordwrap: 100,
            selectors: [
              { selector: 'div[style*="display:none"]', format: 'skip' },
              { selector: 'img', format: 'skip' },
              { selector: 'a', options: { hideLinkHrefIfSameAsText: true } },
            ],
          }).trim();
    return { subject: subject ?? '', html, text };
  }

  /** The MJML of a layout: the theme folder first, then the built-in `default` theme. */
  private async layout(theme: string, name: string): Promise<string> {
    if (!LAYOUT_NAME.test(name)) {
      throw new LaunchwrightError('mail.layout.unknown', `"${name}" is not a layout name.`, { context: { layout: name } });
    }
    const themeDir = this.config.layouts[theme];
    if (themeDir === undefined && theme !== 'default') {
      throw new LaunchwrightError('mail.theme.unknown', `Mail theme "${theme}" has no layout folder in config mail.templates.layouts.`, {
        context: { theme, known: ['default', ...Object.keys(this.config.layouts)] },
      });
    }
    const dirs = [...(themeDir !== undefined ? [resolve(themeDir)] : []), BUILTIN_LAYOUTS];
    for (const dir of dirs) {
      const found = await this.readLayout(join(dir, `${name}.mjml`));
      if (found !== undefined) return found;
    }
    throw new LaunchwrightError('mail.layout.unknown', `Theme "${theme}" has no mail layout "${name}" (looked in ${dirs.join(', ')}).`, {
      context: { theme, layout: name },
    });
  }

  private readLayout(path: string): Promise<string | undefined> {
    const read = async () => (await readTextOrNull(path)) ?? undefined;
    if (!this.config.cache) return read();
    let found = this.layoutCache.get(path);
    if (!found) {
      found = read();
      this.layoutCache.set(path, found);
    }
    return found;
  }
}
