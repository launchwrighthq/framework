import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { fakeClock, tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { CODE_WATCH_DEBOUNCE_MS } from '../../../src/config.mts';
import { CodeWatch, treeHash, type TreeWatcher, type WatchPaths } from '../../../src/services/fleet-watch.mts';

const IMAGES = `[target.gpu]
base = "cu128"

[target.vision]
base = "cu128"
repository = "ghcr.io/acme/vision"
`;

/** A project with the code path src/ and the recipe folder gpu/ with images.toml. */
async function project(): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, 'src', 'app'), { recursive: true });
  await mkdir(join(root, 'gpu'), { recursive: true });
  await writeFile(join(root, 'src', 'app', 'host.py'), 'print("v1")\n');
  await writeFile(join(root, 'gpu', 'images.toml'), IMAGES);
  return root;
}

/** The code path src/ and the base path gpu/ of a project. */
function watchPaths(root: string): WatchPaths {
  return { code: [join(root, 'src')], base: [join(root, 'gpu')] };
}

const baseChanged = (target: string): string => `base changed for ${target}: rebuild ${target}`;

/** A watcher that the test triggers by hand. */
function manualWatch(): { watch: TreeWatcher; paths: string[][]; fire(): void } {
  const handlers: Array<() => void> = [];
  const paths: string[][] = [];
  return {
    paths,
    watch: (p, onEvent) => {
      paths.push(p);
      handlers.push(onEvent);
      return { stop: () => undefined };
    },
    fire: () => handlers.forEach((h) => h()),
  };
}

const watches: CodeWatch[] = [];
afterEach(async () => {
  for (const w of watches.splice(0)) await w.stop();
});

async function start(root: string) {
  const clock = fakeClock('2026-11-19T10:00:00Z');
  const trigger = manualWatch();
  const published: string[] = [];
  const lines: string[] = [];
  const w = await CodeWatch.start({
    root,
    paths: watchPaths(root),
    targets: ['gpu'],
    publish: async (t) => void published.push(t),
    baseChanged,
    log: (l) => lines.push(l),
    clock,
    watch: trigger.watch,
  });
  watches.push(w);
  return { w, clock, trigger, published, lines };
}

describe('treeHash', () => {
  it('changes with the bytes of a file and skips bytecode', async () => {
    const root = await project();
    const before = await treeHash(root, [join(root, 'src')]);
    await writeFile(join(root, 'src', 'app', 'host.pyc'), 'bytecode');
    expect(await treeHash(root, [join(root, 'src')])).toBe(before);
    await writeFile(join(root, 'src', 'app', 'host.py'), 'print("v2")\n');
    expect(await treeHash(root, [join(root, 'src')])).not.toBe(before);
  });
});

describe('CodeWatch', () => {
  it('watches the code paths and the base paths', async () => {
    const root = await project();
    const { trigger } = await start(root);
    expect(trigger.paths).toEqual([[join(root, 'src'), join(root, 'gpu')]]);
  });

  it('publishes one overlay after the quiet time of a burst of code changes', async () => {
    const root = await project();
    const { clock, trigger, published, w } = await start(root);
    await writeFile(join(root, 'src', 'app', 'host.py'), 'print("v2")\n');
    trigger.fire();
    await clock.advance(CODE_WATCH_DEBOUNCE_MS - 1000);
    trigger.fire();
    await clock.advance(CODE_WATCH_DEBOUNCE_MS - 1000);
    expect(published).toEqual([]);
    await clock.advance(1000);
    await w.stop();
    expect(published).toEqual(['gpu']);
  });

  it('publishes nothing when the tree holds the same bytes', async () => {
    const root = await project();
    const { clock, trigger, published, w } = await start(root);
    trigger.fire();
    await clock.advance(CODE_WATCH_DEBOUNCE_MS);
    await w.stop();
    expect(published).toEqual([]);
  });

  it('prints the base message and publishes nothing on a base change', async () => {
    const root = await project();
    const { clock, trigger, published, lines, w } = await start(root);
    await writeFile(join(root, 'gpu', 'images.toml'), `${IMAGES}apt = ["ffmpeg"]\n`);
    await writeFile(join(root, 'src', 'app', 'host.py'), 'print("v2")\n');
    trigger.fire();
    await clock.advance(CODE_WATCH_DEBOUNCE_MS);
    await w.stop();
    expect(published).toEqual([]);
    expect(lines.at(-1)).toBe('base changed for gpu: rebuild gpu');
  });

  it('logs a failed publish and tries again at the next change', async () => {
    const root = await project();
    const clock = fakeClock('2026-11-19T10:00:00Z');
    const trigger = manualWatch();
    const lines: string[] = [];
    let tries = 0;
    const w = await CodeWatch.start({
      root,
      paths: watchPaths(root),
      targets: ['gpu'],
      baseChanged,
      publish: async () => {
        tries += 1;
        if (tries === 1) throw new LaunchwrightError('dev.fleet.publish', 'lw-gpu update gpu failed: storage down');
      },
      log: (l) => lines.push(l),
      clock,
      watch: trigger.watch,
    });
    watches.push(w);
    await writeFile(join(root, 'src', 'app', 'host.py'), 'print("v2")\n');
    trigger.fire();
    await clock.advance(CODE_WATCH_DEBOUNCE_MS);
    trigger.fire();
    await clock.advance(CODE_WATCH_DEBOUNCE_MS);
    await w.stop();
    expect(tries).toBe(2);
    expect(lines).toContain('code watch: dev.fleet.publish: lw-gpu update gpu failed: storage down');
  });
});
