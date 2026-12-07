// The Lighthouse runner: one fresh headless Chromium per run, simulated throttling, and the
// performance category unless the run asks for all of them. Tests replace it with a runner that
// returns recorded reports, so no unit test starts a browser.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { PerfForm } from '../config.mts';
import type { Lhr } from './report.mts';

/** One Lighthouse run of one address. */
export interface LighthouseRequest {
  url: string;
  form: PerfForm;
  /** `performance` alone, or every category of the default config. */
  categories: 'performance' | 'all';
}

export interface LighthouseRunner {
  /** The version of the Chromium binary, such as `145.0.7632.6`. */
  chromium(): Promise<string>;
  /** Runs Lighthouse once. A page that does not load gives a report with `runtimeError`, or throws. */
  run(req: LighthouseRequest): Promise<Lhr>;
  /** The HTML report of a run. */
  html(lhr: Lhr): Promise<string>;
}

interface LighthouseModule {
  default(url: string, flags: Record<string, unknown>, config?: unknown): Promise<{ lhr: unknown } | undefined>;
  generateReport(lhr: unknown, format: 'html'): string;
  desktopConfig: unknown;
}

interface ChromeLauncherModule {
  launch(opts: { chromePath: string; chromeFlags: string[] }): Promise<{ port: number; kill(): void | Promise<void> }>;
}

const run = promisify(execFile);

/** The flags of each Chromium that Lighthouse drives. A root user (a CI container) also needs `--no-sandbox`. */
function chromeFlags(): string[] {
  const flags = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check'];
  return process.getuid?.() === 0 ? [...flags, '--no-sandbox'] : flags;
}

async function load(): Promise<{ lighthouse: LighthouseModule; launcher: ChromeLauncherModule }> {
  const [lighthouse, launcher] = await Promise.all([import('lighthouse'), import('chrome-launcher')]);
  return { lighthouse: lighthouse as unknown as LighthouseModule, launcher: launcher as unknown as ChromeLauncherModule };
}

/** The runner of the real Lighthouse with the Chromium at `chromePath`. It loads Lighthouse at the first call. */
export function lighthouseRunner(chromePath: string): LighthouseRunner {
  let modules: ReturnType<typeof load> | undefined;
  const mods = (): ReturnType<typeof load> => (modules ??= load());
  return {
    async chromium() {
      const { stdout } = await run(chromePath, ['--version'], { timeout: 10_000 });
      return /\d+\.\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? stdout.trim();
    },
    async run(req) {
      const { lighthouse, launcher } = await mods();
      const chrome = await launcher.launch({ chromePath, chromeFlags: chromeFlags() });
      try {
        const flags = {
          port: chrome.port,
          output: 'json',
          logLevel: 'error',
          throttlingMethod: 'simulate',
          disableFullPageScreenshot: true,
          ...(req.categories === 'performance' ? { onlyCategories: ['performance'] } : {}),
        };
        const result = await lighthouse.default(req.url, flags, req.form === 'desktop' ? lighthouse.desktopConfig : undefined);
        if (result === undefined) throw new LaunchwrightError('perf.lighthouse', `perf.lighthouse: Lighthouse gave no result for ${req.url}`, { context: { url: req.url } });
        return result.lhr as Lhr;
      } finally {
        await chrome.kill();
      }
    },
    async html(lhr) {
      return (await mods()).lighthouse.generateReport(lhr, 'html');
    },
  };
}
