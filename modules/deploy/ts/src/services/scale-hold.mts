// The hold of scale-in during a deploy: a rollout asks the autoscaler not to release a member of
// the target's pools while it runs. The hold ends by itself after its minutes, so a deploy that
// dies never holds a pool for good.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** A hold never lasts longer than this: the default of config `deploy.holdMaxMinutes`. */
export const HOLD_MAX_MINUTES = 45;

/** Where the holds of the pools live. A deploy and the autoscaler must read the same store. */
export interface ScaleHold {
  /** Holds scale-in of the pools for `minutes`, 1 to the longest hold (default 45). */
  hold(pools: string[], minutes: number): Promise<void>;
  release(pools: string[]): Promise<void>;
  /** The end of the hold of a pool in epoch ms, or null when it is not held. */
  until(pool: string): Promise<number | null>;
}

/** The holds file, relative to the project root. */
export const HOLDS_FILE = '.lw/deploy/holds.json';

/** The holds of a project in `.lw/deploy/holds.json`, for a deploy and an autoscaler on one host. */
export class FileScaleHold implements ScaleHold {
  constructor(
    private readonly root: string,
    private readonly now: () => number,
    private readonly maxMinutes: number = HOLD_MAX_MINUTES,
  ) {}

  private get path(): string {
    return join(this.root, HOLDS_FILE);
  }

  private async read(): Promise<Record<string, number>> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw new LaunchwrightError('deploy.hold.read', `cannot read ${HOLDS_FILE}`, { cause });
    }
    try {
      return JSON.parse(text) as Record<string, number>;
    } catch (cause) {
      throw new LaunchwrightError('deploy.hold.read', `${HOLDS_FILE} is not JSON; delete it`, { cause });
    }
  }

  private async write(holds: Record<string, number>): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(`${this.path}.tmp`, `${JSON.stringify(holds)}\n`);
    await rename(`${this.path}.tmp`, this.path);
  }

  async hold(pools: string[], minutes: number): Promise<void> {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > this.maxMinutes) {
      throw new LaunchwrightError('deploy.hold.minutes', `a hold lasts 1 to ${this.maxMinutes} minutes, not ${minutes}`, { context: { minutes } });
    }
    const holds = await this.read();
    for (const p of pools) holds[p] = this.now() + minutes * 60_000;
    await this.write(holds);
  }

  async release(pools: string[]): Promise<void> {
    const holds = await this.read();
    for (const p of pools) delete holds[p];
    await this.write(holds);
  }

  async until(pool: string): Promise<number | null> {
    const end = (await this.read())[pool];
    return typeof end === 'number' && end > this.now() ? end : null;
  }
}
