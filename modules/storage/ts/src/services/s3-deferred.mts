import type { Readable } from 'node:stream';
import { BaseDriver } from '@launchwrighthq/kernel';
import {
  type CopyOptions,
  type ObjectInfo,
  type PresignOptions,
  type PutOptions,
  STORAGE_SPEC_VERSION,
  type StorageBody,
  type StorageDriver,
} from '../drivers/storage/contract.mts';
import { parseS3Config, S3_CAPABILITIES, type S3Config } from './s3-config.mts';

/** The part of `@launchwrighthq/storage/s3` that this file loads. */
interface S3Module {
  S3StorageDriver: new (raw: Record<string, unknown>) => StorageDriver;
}

/**
 * The `s3` driver of the manager. It checks the config at once and imports the AWS SDK on its
 * first call, so a process that never uses S3 never loads the SDK. The specifier is not a literal
 * for TypeScript, so a program that imports the `.` export loads no AWS SDK types.
 */
export class DeferredS3StorageDriver extends BaseDriver implements StorageDriver {
  readonly config: S3Config;
  private loaded: Promise<StorageDriver> | undefined;

  constructor(private readonly raw: Record<string, unknown>) {
    super('s3', STORAGE_SPEC_VERSION, S3_CAPABILITIES);
    this.config = parseS3Config(raw);
  }

  /** The S3 driver with its SDK client, built on the first call. */
  load(): Promise<StorageDriver> {
    this.loaded ??= (import('../drivers/storage/s3.mts' as string) as Promise<S3Module>).then((m) => new m.S3StorageDriver(this.raw));
    return this.loaded;
  }

  async put(key: string, body: StorageBody, opts?: PutOptions): Promise<void> {
    return (await this.load()).put(key, body, opts);
  }

  async get(key: string): Promise<Readable | null> {
    return (await this.load()).get(key);
  }

  async getStream(key: string): Promise<Readable | null> {
    return (await this.load()).get(key);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    return (await this.load()).head(key);
  }

  async delete(key: string): Promise<void> {
    return (await this.load()).delete(key);
  }

  async deletePrefix(prefix: string): Promise<number> {
    return (await this.load()).deletePrefix(prefix);
  }

  async copy(from: string, to: string, opts?: CopyOptions): Promise<void> {
    return (await this.load()).copy(from, to, opts);
  }

  async *list(prefix: string): AsyncIterable<ObjectInfo> {
    yield* (await this.load()).list(prefix);
  }

  async presign(key: string, opts: PresignOptions): Promise<string> {
    return (await this.load()).presign(key, opts);
  }
}
