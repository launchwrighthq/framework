import { type Container, type DriverFactory, LaunchwrightError, Manager } from '@launchwrighthq/kernel';
import type { StorageConfig } from '../config.mts';
import type { StorageDriver } from '../drivers/storage/contract.mts';
import { BunnyStorageDriver } from '../drivers/storage/bunny.mts';
import { FakeStorageDriver } from '../drivers/storage/fake.mts';
import { LocalStorageDriver } from '../drivers/storage/local.mts';
import { checkPresign, type KeyTemplate, type KeyVars, type PresignRequest, storageKey } from './keys.mts';
import { missingCapability } from './body.mts';
import { DeferredS3StorageDriver } from './s3-deferred.mts';

/** A presigned request that the rules of a template allowed. */
export interface PresignedRequest {
  key: string;
  method: 'GET' | 'PUT';
  url: string;
  expiresIn: number;
  /** Headers that the client must send with the request. */
  headers: Record<string, string>;
}

/**
 * The storage drivers of a project, plus the key templates of the `storage` config section.
 * `driver(name?)` gives a driver; `key()` and `presign()` apply the templates and their rules.
 */
export class StorageManager extends Manager<StorageDriver> {
  protected readonly kind = 'storage';
  protected readonly drivers: Record<string, DriverFactory<StorageDriver>> = {
    local: (cfg) => new LocalStorageDriver(cfg),
    s3: (cfg) => new DeferredS3StorageDriver(cfg),
    bunny: (cfg) => new BunnyStorageDriver(cfg),
    fake: (cfg) => new FakeStorageDriver(cfg),
  };
  readonly templates: Record<string, KeyTemplate>;

  constructor(config: StorageConfig, container: Container) {
    super(config, container);
    this.templates = config.templates ?? {};
  }

  /** The template of a name. Throws `storage.template.unknown`. */
  template(name: string): KeyTemplate {
    const t = Object.hasOwn(this.templates, name) ? this.templates[name] : undefined;
    if (!t) {
      throw new LaunchwrightError('storage.template.unknown', `No storage key template "${name}" in config storage.templates`, {
        context: { template: name, known: Object.keys(this.templates) },
      });
    }
    return t;
  }

  /** The key of a named template. See `storageKey`. */
  key(name: string, vars: KeyVars, opts: { generation?: number } = {}): string {
    return storageKey(this.template(name), vars, opts);
  }

  /**
   * A presigned URL for a key of a named template. The rules of the template decide the
   * longest life, and for a PUT the content types and the largest body.
   */
  async presign(
    name: string,
    vars: KeyVars,
    req: PresignRequest & { generation?: number; driver?: string },
  ): Promise<PresignedRequest> {
    const def = this.template(name);
    const key = storageKey(def, vars, req.generation !== undefined ? { generation: req.generation } : {});
    const expiresIn = checkPresign(def, req);
    const driver = this.driver(req.driver);
    if (!driver.supports('presign')) throw missingCapability(driver.name, 'presign');
    const contentType = req.method === 'PUT' ? req.contentType : undefined;
    const url = await driver.presign(key, {
      method: req.method,
      expiresIn,
      ...(contentType !== undefined ? { contentType } : {}),
    });
    return { key, method: req.method, url, expiresIn, headers: contentType !== undefined ? { 'content-type': contentType } : {} };
  }
}
