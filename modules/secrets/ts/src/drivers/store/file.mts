import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { parseDotenv } from '../../services/dotenv.mts';
import { STORE_SPEC_VERSION, type SecretsDriver } from './contract.mts';

export const fileConfig = z.strictObject({
  /** One dotenv file, or several. A later file wins for a key. */
  path: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
});

/**
 * Reads secrets from dotenv files by path. It supports `list`, not `write`. It reads the files on
 * each call, so an edit takes effect without a restart. It never logs or prints a value.
 */
export class FileSecretsDriver extends BaseDriver implements SecretsDriver {
  private readonly paths: string[];

  constructor(cfg: Record<string, unknown>) {
    super('file', STORE_SPEC_VERSION, ['list']);
    const { path } = fileConfig.parse(cfg);
    this.paths = Array.isArray(path) ? path : [path];
    for (const p of this.paths) {
      if (!existsSync(p)) {
        throw new LaunchwrightError('secrets.file.missing', `secrets file ${p} does not exist`, {
          context: { key: 'path', path: p },
        });
      }
    }
  }

  async get(key: string): Promise<string | undefined> {
    return (await this.load()).get(key);
  }

  async list(prefix: string): Promise<string[]> {
    return [...(await this.load()).keys()].filter((k) => k.startsWith(prefix)).sort();
  }

  private async load(): Promise<Map<string, string>> {
    const merged = new Map<string, string>();
    for (const p of this.paths) {
      let text: string;
      try {
        text = await readFile(p, 'utf8');
      } catch (cause) {
        throw new LaunchwrightError('secrets.file.read', `cannot read secrets file ${p}`, { cause, context: { path: p } });
      }
      for (const [k, v] of parseDotenv(text, p)) merged.set(k, v);
    }
    return merged;
  }
}
