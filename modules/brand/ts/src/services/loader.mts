// Reads the brand folders `<dir>/<slug>/brand.json`. Moved from `tenancy`: `tenancy`
// re-exports it with its own error codes, so its callers see no change.
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { BRAND_FILE, BRAND_SLUG, brandAssets, brandSchema, type Brand } from './brand-json.mts';

/** A brand and where it came from. */
export interface LoadedBrand {
  slug: string;
  /** The absolute brand folder. */
  dir: string;
  /** The absolute path of `brand.json`. */
  file: string;
  brand: Brand;
}

export interface BrandLoaderOptions {
  /** The first part of every error code, for example `brand` gives `brand.invalid`. Default `brand`. */
  codePrefix?: string;
}

function errnoOf(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException).code;
}

/**
 * Reads `<dir>/<slug>/brand.json`, checks it against `brandSchema`, and checks that each asset
 * file it names exists. A loaded brand stays in memory; `reload()` drops them.
 * Errors (with the default prefix): `brand.slug`, `brand.missing`, `brand.read`, `brand.invalid`
 * (context `key`), `brand.asset` (context `key`), `brand.dir`.
 */
export class BrandLoader {
  readonly dir: string;
  private readonly prefix: string;
  private readonly loaded = new Map<string, Promise<LoadedBrand>>();

  constructor(dir: string, opts: BrandLoaderOptions = {}) {
    this.dir = resolve(dir);
    this.prefix = opts.codePrefix ?? 'brand';
  }

  load(slug: string): Promise<LoadedBrand> {
    let p = this.loaded.get(slug);
    if (!p) {
      p = this.read(slug);
      this.loaded.set(slug, p);
      // A failed load is not kept, so a fixed file loads at the next call.
      p.catch(() => this.loaded.delete(slug));
    }
    return p;
  }

  /** The slugs of the folders under `dir` that hold a `brand.json`, sorted. */
  async slugs(): Promise<string[]> {
    let names: string[];
    try {
      names = (await readdir(this.dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch (err) {
      throw new LaunchwrightError(this.code('dir'), `Cannot read the brand folder ${this.dir}.`, { cause: err, context: { dir: this.dir } });
    }
    const slugs: string[] = [];
    for (const name of names.sort()) {
      if ((await pathKind(join(this.dir, name, BRAND_FILE))) !== 'missing') slugs.push(name);
    }
    return slugs;
  }

  /** Every brand folder under `dir` that holds a `brand.json`, by slug. */
  async loadAll(): Promise<LoadedBrand[]> {
    return Promise.all((await this.slugs()).map((s) => this.load(s)));
  }

  /** The absolute path of an asset of a loaded brand. */
  asset(b: LoadedBrand, path: string): string {
    return join(b.dir, path);
  }

  reload(): void {
    this.loaded.clear();
  }

  private code(name: string): string {
    return `${this.prefix}.${name}`;
  }

  private async read(slug: string): Promise<LoadedBrand> {
    if (!BRAND_SLUG.test(slug)) {
      throw new LaunchwrightError(this.code('slug'), `"${slug}" is not a tenant slug, so it has no brand folder.`, { context: { slug } });
    }
    const dir = join(this.dir, slug);
    const file = join(dir, BRAND_FILE);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (err) {
      if (errnoOf(err) === 'ENOENT') {
        throw new LaunchwrightError(this.code('missing'), `Tenant "${slug}" has no ${file}.`, { cause: err, context: { slug, file } });
      }
      throw new LaunchwrightError(this.code('read'), `Cannot read ${file}.`, { cause: err, context: { slug, file } });
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (err) {
      throw new LaunchwrightError(this.code('invalid'), `${file} is not valid JSON.`, { cause: err, context: { slug, file, key: '' } });
    }
    const parsed = brandSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const key = issue?.path.map(String).join('.') ?? '';
      throw new LaunchwrightError(this.code('invalid'), `${file}: key "${key}" ${issue?.message ?? 'is invalid'}.`, {
        cause: parsed.error,
        context: { slug, file, key },
      });
    }
    for (const [key, path] of brandAssets(parsed.data)) {
      if ((await pathKind(join(dir, path))) === 'missing') {
        throw new LaunchwrightError(this.code('asset'), `${file}: key "${key}" names ${path}, which does not exist in ${dir}.`, {
          context: { slug, file, key, path },
        });
      }
    }
    return { slug, dir, file, brand: parsed.data };
  }
}
