import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { templatePublished, templateToggled } from '../events.mts';
import { mailTemplates, type TemplateMessages } from '../schema.mts';

/** A template id: lower case letters, digits, `.`, `_` and `-`, for example `auth.magic-link`. */
export const TEMPLATE_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const LOCALE_FILE = /^([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\.json$/;

/** The parts of a template from one source. A missing part comes from the next source. */
export interface TemplateParts {
  layout?: string;
  body?: string;
  text?: string;
  messages: TemplateMessages;
  /** Sample variables for `lw mail preview` (`preview.json`). */
  preview?: Record<string, unknown>;
}

/** An override row of `mail_templates`. */
export type TemplateVersion = typeof mailTemplates.$inferSelect;

export function assertTemplateId(id: string): void {
  if (!TEMPLATE_ID.test(id)) {
    throw new LaunchwrightError('mail.template.id', `"${id}" is not a template id: use a-z, 0-9, ".", "_" and "-".`, {
      context: { templateId: id },
    });
  }
}

/** The text of a file, or undefined when it does not exist. Another failure throws `kernel.fs.read`. */
async function readOptional(path: string): Promise<string | undefined> {
  return (await readTextOrNull(path)) ?? undefined;
}

function parseJson(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('mail.template.read', `${path} is not valid JSON.`, { cause, context: { path } });
  }
}

function asMessages(path: string, value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !Object.values(value).every((v) => typeof v === 'string')) {
    throw new LaunchwrightError('mail.template.read', `${path} must map message keys to strings.`, { context: { path } });
  }
  return value as Record<string, string>;
}

/**
 * Template files. The project folder `dir` comes first, then each module folder in the order
 * that `addModuleDir` added it. The first folder with `<templateId>/template.mjml` gives the whole
 * template. A template is the folder `<dir>/<templateId>/` with:
 * - `template.mjml`: the MJML body that goes into the layout;
 * - `messages/<locale>.json`: message key to ICU message, with `subject` and optional `preheader`;
 * - `template.json` (optional): `{ "layout": "<name>" }`, default `base`;
 * - `text.txt` (optional): the text part with placeholders; else text made from the HTML;
 * - `preview.json` (optional): sample variables for `lw mail preview`.
 */
export class FileTemplates {
  private readonly cache = new Map<string, Promise<TemplateParts | null>>();
  private readonly moduleDirs: string[] = [];
  readonly dir: string;

  constructor(
    dir: string,
    private readonly useCache = true,
  ) {
    this.dir = resolve(dir);
  }

  /** Adds the template folder of a module. A project template of the same id in `dir` wins. */
  addModuleDir(dir: string): void {
    const full = resolve(dir);
    if (full === this.dir || this.moduleDirs.includes(full)) return;
    this.moduleDirs.push(full);
    this.cache.clear();
  }

  /** The template folders in lookup order: the project folder, then the module folders. */
  get dirs(): string[] {
    return [this.dir, ...this.moduleDirs];
  }

  /** The parts of a template, or null when no folder has its `template.mjml`. */
  load(id: string): Promise<TemplateParts | null> {
    assertTemplateId(id);
    if (!this.useCache) return this.read(id);
    let found = this.cache.get(id);
    if (!found) {
      found = this.read(id);
      this.cache.set(id, found);
      found.catch(() => this.cache.delete(id));
    }
    return found;
  }

  private async read(id: string): Promise<TemplateParts | null> {
    for (const dir of this.dirs) {
      const parts = await this.readFolder(join(dir, id));
      if (parts !== null) return parts;
    }
    return null;
  }

  private async readFolder(folder: string): Promise<TemplateParts | null> {
    const body = await readOptional(join(folder, 'template.mjml'));
    if (body === undefined) return null;
    const metaPath = join(folder, 'template.json');
    const metaText = await readOptional(metaPath);
    const meta = metaText === undefined ? {} : (parseJson(metaPath, metaText) as { layout?: unknown });
    if (meta.layout !== undefined && typeof meta.layout !== 'string') {
      throw new LaunchwrightError('mail.template.read', `${metaPath}: "layout" must be a string.`, { context: { path: metaPath } });
    }
    const text = await readOptional(join(folder, 'text.txt'));
    const previewPath = join(folder, 'preview.json');
    const previewText = await readOptional(previewPath);
    const messages: TemplateMessages = {};
    let files: string[] = [];
    try {
      files = await readdir(join(folder, 'messages'));
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new LaunchwrightError('mail.template.read', `Cannot list ${join(folder, 'messages')}.`, { cause });
      }
    }
    for (const file of files.sort()) {
      const match = LOCALE_FILE.exec(file);
      if (!match) continue;
      const path = join(folder, 'messages', file);
      messages[match[1]!] = asMessages(path, parseJson(path, (await readOptional(path)) ?? '{}'));
    }
    return {
      body,
      messages,
      ...(typeof meta.layout === 'string' ? { layout: meta.layout } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(previewText !== undefined ? { preview: parseJson(previewPath, previewText) as Record<string, unknown> } : {}),
    };
  }
}

/** The versioned overrides in table `mail_templates`. */
export class TemplateVersions {
  constructor(
    private readonly db: Db,
    /** The bus that gets the events of `events.mts` after each change. */
    private readonly events?: () => Pick<EventBus, 'emit'> | undefined,
  ) {}

  private async emitted(row: TemplateVersion, toggled: boolean): Promise<void> {
    const payload = { templateId: row.templateId, tenantId: row.tenantId, version: row.version, active: row.active };
    await this.events?.()?.emit(toggled ? templateToggled : templatePublished, payload, { tx: this.db });
  }

  /** The newest active override: the tenant row first, then the row for every tenant. Null when none. */
  async current(templateId: string, tenantId?: string): Promise<TemplateVersion | null> {
    const t = mailTemplates;
    const tenant = tenantId ? or(eq(t.tenantId, tenantId), isNull(t.tenantId)) : isNull(t.tenantId);
    const rows = await this.db
      .select()
      .from(t)
      .where(and(eq(t.templateId, templateId), eq(t.active, true), tenant))
      .orderBy(sql`${t.tenantId} is null`, desc(t.version))
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * Stores a new version of a template override and gives it. The version is the highest one of
   * this template id and tenant plus 1. The row is active.
   */
  async publish(
    templateId: string,
    parts: { layout?: string | null; body?: string | null; text?: string | null; messages?: TemplateMessages },
    opts: { tenantId?: string; createdBy?: string } & WriteOptions = {},
  ): Promise<TemplateVersion> {
    if (opts.tx) return withTx(this, opts.tx).publish(templateId, parts, { ...opts, tx: undefined });
    assertTemplateId(templateId);
    const t = mailTemplates;
    const published = await this.db.transaction(async (tx) => {
      // One writer per template and tenant at a time, so two publishes never take one version.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mail.templates:${templateId}:${opts.tenantId ?? '*'}`}))`);
      const tenant = opts.tenantId ? eq(t.tenantId, opts.tenantId) : isNull(t.tenantId);
      const [top] = await tx
        .select({ v: sql<number>`coalesce(max(${t.version}), 0)` })
        .from(t)
        .where(and(eq(t.templateId, templateId), tenant));
      const [row] = await tx
        .insert(t)
        .values({
          templateId,
          tenantId: opts.tenantId ?? null,
          version: Number(top?.v ?? 0) + 1,
          layout: parts.layout ?? null,
          body: parts.body ?? null,
          text: parts.text ?? null,
          messages: parts.messages ?? {},
          createdBy: opts.createdBy ?? null,
        })
        .returning();
      if (!row) throw new LaunchwrightError('mail.template.publish', `Publish of ${templateId} stored no row.`);
      return row;
    });
    await this.emitted(published, false);
    return published;
  }

  /** Every version of a template id and tenant, newest first. */
  async versions(templateId: string, tenantId?: string): Promise<TemplateVersion[]> {
    const t = mailTemplates;
    return this.db
      .select()
      .from(t)
      .where(and(eq(t.templateId, templateId), tenantId ? eq(t.tenantId, tenantId) : isNull(t.tenantId)))
      .orderBy(desc(t.version));
  }

  /** Turns one version on or off. An inactive row does not override. Throws `mail.template.version` for a missing version. */
  async setActive(templateId: string, version: number, active: boolean, tenantId?: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).setActive(templateId, version, active, tenantId);
    const t = mailTemplates;
    const rows = await this.db
      .update(t)
      .set({ active })
      .where(and(eq(t.templateId, templateId), eq(t.version, version), tenantId ? eq(t.tenantId, tenantId) : isNull(t.tenantId)))
      .returning();
    if (rows[0] === undefined) {
      throw new LaunchwrightError('mail.template.version', `Template ${templateId} has no version ${version}.`, {
        context: { templateId, version },
      });
    }
    await this.emitted(rows[0], true);
  }
}
