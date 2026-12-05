import type { CacheManager } from '@launchwrighthq/cache';

/**
 * Where a Telegram `file_id` of a rendered image is kept. A `file_id` is valid only for the bot
 * that sent the photo, so `scope` names the bot (and the tenant, when a project has tenants).
 * The `telegram` module, or a project table such as `telegram_cards (tenant_id, card_hash, file_id)`,
 * implements it and binds it in `FILE_ID_CACHE`.
 */
export interface FileIdCache {
  get(hash: string, scope: string): Promise<string | undefined>;
  set(hash: string, scope: string, fileId: string): Promise<void>;
}

/** The default `FileIdCache`: keys `renderer:file_id:<scope>:<hash>` in `cache`, without expiry. */
export class CacheFileIdCache implements FileIdCache {
  constructor(private readonly cache: CacheManager) {}

  private key(hash: string, scope: string): string {
    return `renderer:file_id:${scope}:${hash}`;
  }

  async get(hash: string, scope: string): Promise<string | undefined> {
    const v = await this.cache.get<string>(this.key(hash, scope));
    return typeof v === 'string' ? v : undefined;
  }

  async set(hash: string, scope: string, fileId: string): Promise<void> {
    await this.cache.set(this.key(hash, scope), fileId);
  }
}

/** A `FileIdCache` in process memory, for tests and one-process bots. */
export class MemoryFileIdCache implements FileIdCache {
  readonly entries = new Map<string, string>();

  async get(hash: string, scope: string): Promise<string | undefined> {
    return this.entries.get(`${scope}:${hash}`);
  }

  async set(hash: string, scope: string, fileId: string): Promise<void> {
    this.entries.set(`${scope}:${hash}`, fileId);
  }
}
