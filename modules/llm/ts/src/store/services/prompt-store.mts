// The optional override layer of the prompt folder: `llm_prompts` rows, newest version per path.
import { type EventBus, systemClock } from '@launchwrighthq/kernel';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { asc, desc, eq } from 'drizzle-orm';
import { promptPublished } from '../events.mts';
import { llmPrompts } from '../schema.mts';
import type { PromptOverride } from '../../services/prompt-catalogue.mts';
import { type PromptLibrary, PromptError } from '../../services/prompts.mts';

export type { PromptOverride };

/**
 * Reads and writes prompt overrides. `put` checks the new text against the format with the other
 * files of the folder, and refuses it on a fault. `library()` gives the folder with the newest
 * override of each path in place of the file; it stays in memory for `cacheMs`.
 */
export class PromptOverrides {
  private cached: { at: number; overrides: Map<string, string> } | undefined;
  private applied: { base: PromptLibrary; key: string; library: PromptLibrary } | undefined;

  constructor(
    private readonly db: Db,
    /** `events`: the bus that gets the events of `../events.mts` after each change. */
    private readonly opts: { cacheMs?: number; now?: () => number; events?: Pick<EventBus, 'emit'> } = {},
  ) {}

  private now(): number {
    return this.opts.now?.() ?? systemClock.now();
  }

  /** The newest override of each path. */
  async latest(): Promise<Map<string, string>> {
    if (this.cached && this.now() - this.cached.at < (this.opts.cacheMs ?? 30_000)) return this.cached.overrides;
    const rows = await this.db.select().from(llmPrompts).orderBy(asc(llmPrompts.path), desc(llmPrompts.version));
    const out = new Map<string, string>();
    for (const r of rows) if (!out.has(r.path)) out.set(r.path, r.body);
    this.cached = { at: this.now(), overrides: out };
    return out;
  }

  /**
   * The folder with the newest overrides applied. The same overrides give the same library, so its
   * loaded calls stay. A changed override gives a new library, which loads each call again.
   */
  async library(base: PromptLibrary): Promise<PromptLibrary> {
    const overrides = await this.latest();
    if (overrides.size === 0) return base;
    const key = JSON.stringify([...overrides.entries()]);
    if (this.applied?.base === base && this.applied.key === key) return this.applied.library;
    const library = base.withOverrides(overrides);
    this.applied = { base, key, library };
    return library;
  }

  /** Stores a new version of `path`. Throws PromptError with the faults when the text breaks the format. */
  async put(base: PromptLibrary, path: string, body: string, opts: WriteOptions = {}): Promise<PromptOverride> {
    if (opts.tx) return withTx(this, opts.tx).put(base, path, body);
    const current = await this.latest();
    const candidate = base.withOverrides(new Map([...current, [path, body]]));
    const faults = candidate.check(path);
    if (faults.length > 0) throw new PromptError(`The override of ${path} breaks the format: ${faults.join('; ')}`, { path, faults });
    const stored = await this.db.transaction(async (tx) => {
      const [last] = await tx.select({ v: llmPrompts.version }).from(llmPrompts).where(eq(llmPrompts.path, path)).orderBy(desc(llmPrompts.version)).limit(1);
      const [row] = await tx
        .insert(llmPrompts)
        .values({ path, version: (last?.v ?? 0) + 1, body })
        .returning();
      this.cached = undefined;
      const r = row as typeof llmPrompts.$inferSelect;
      return { path: r.path, version: r.version, body: r.body, createdAt: r.createdAt };
    });
    await this.opts.events?.emit(promptPublished, { path: stored.path, version: stored.version }, { tx: this.db });
    return stored;
  }

  /** Every override version of one path, oldest first. */
  async versions(path: string): Promise<PromptOverride[]> {
    const rows = await this.db.select().from(llmPrompts).where(eq(llmPrompts.path, path)).orderBy(asc(llmPrompts.version));
    return rows.map((r) => ({ path: r.path, version: r.version, body: r.body, createdAt: r.createdAt }));
  }

  /** Every override version, by path and version. */
  async list(): Promise<PromptOverride[]> {
    const rows = await this.db.select().from(llmPrompts).orderBy(asc(llmPrompts.path), asc(llmPrompts.version));
    return rows.map((r) => ({ path: r.path, version: r.version, body: r.body, createdAt: r.createdAt }));
  }
}
