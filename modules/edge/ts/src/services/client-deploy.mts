// The steps around a client upload: chunk retention with its skip rules, the deploy
// probe and the Pages 404 check. `lw edge deploy` and `deployStatic` share them.
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { EdgeConfig } from '../config.mts';
import { type ProbeResult, probeSite } from './probe.mts';
import { type ArchiveStore, type RetentionRun, retainAssets } from './retention.mts';

/** What the CLI knows of the `storage` module: the environment, the install, and the driver that the environment picks. */
export interface ArchiveTarget {
  env: string;
  installed: boolean;
  store?: ArchiveStore;
}

/** The `retention` field of the `--json` output. */
export interface RetentionReport {
  status: 'retained' | 'skipped' | 'failed';
  merged: number;
  archived: number;
  pruned: number;
  reason?: string;
}

export interface RetentionSetup {
  config: EdgeConfig['retention'];
  archive: ArchiveTarget;
  /** `--no-retain`: retention is off for this run. */
  off?: boolean;
  /** The generation of this deploy in ms, one per command run. */
  now: number;
  warn: (line: string) => void;
}

export interface SiteRetention {
  readonly report: RetentionReport;
  /** The folder to upload: a copy that holds the merged chunks, else the build folder. */
  readonly folder: string;
  /** Archives and prunes. Call after the provider accepted the deploy. False: required, and the archive failed. */
  finish(): Promise<boolean>;
  /** Removes the copy. */
  close(): Promise<void>;
}

/**
 * Merges the archive window of `site` into a copy of `folder`. A skip or a merge failure prints
 * one `warn` line and uploads the build folder as it is. With `edge.retention.required` it throws
 * `edge.retention.required` instead, before any upload.
 */
export async function beginRetention(setup: RetentionSetup, site: string, folder: string): Promise<SiteRetention> {
  const { config, archive } = setup;
  if (setup.off === true) {
    setup.warn(`warn retention off for this run of ${site}: --no-retain`);
    return idle(folder, 'skipped', '--no-retain');
  }
  // With no storage module, retention stays quietly off unless the config asks for it.
  if (!(config.enabled ?? (archive.installed || config.required))) {
    return idle(folder, 'skipped', config.enabled === false ? 'edge.retention.enabled is false' : 'the storage module is not installed');
  }
  if (archive.store === undefined) return refuse(setup, site, folder, 'skipped', `no storage driver for env ${archive.env}; run lw add storage or set drivers.${archive.env}.storage`);
  let merged: { copy: string; run: RetentionRun } | undefined;
  try {
    merged = await mergeIntoCopy(setup, site, folder, archive.store);
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    return refuse(setup, site, folder, 'failed', err.message, err);
  }
  if (merged === undefined) return refuse(setup, site, folder, 'skipped', `no ${join(folder, config.dir)}`);
  return retained(setup, merged.copy, merged.run);
}

/** Copies `folder` and merges the archive window into the copy. Undefined: the build has no asset folder. */
async function mergeIntoCopy(setup: RetentionSetup, site: string, folder: string, store: ArchiveStore): Promise<{ copy: string; run: RetentionRun } | undefined> {
  const { config } = setup;
  if ((await pathKind(join(folder, config.dir))) !== 'dir') return undefined;
  const copy = await copyFolder(folder);
  try {
    return { copy, run: await retainAssets({ store, folder: copy, site, now: setup.now, prefix: config.prefix, dir: config.dir, days: config.days, deploys: config.deploys }) };
  } catch (err) {
    await rm(copy, { recursive: true, force: true });
    throw err;
  }
}

function retained(setup: RetentionSetup, copy: string, run: RetentionRun): SiteRetention {
  const report: RetentionReport = { status: 'retained', merged: run.merged, archived: 0, pruned: 0 };
  return {
    report,
    folder: copy,
    async finish() {
      try {
        Object.assign(report, await run.finish());
        return true;
      } catch (err) {
        if (!(err instanceof LaunchwrightError)) throw err;
        setup.warn(`warn retention archive failed: ${err.message}`);
        Object.assign(report, { status: 'failed', reason: `archive failed: ${err.message}` });
        return !setup.config.required;
      }
    },
    close: () => rm(copy, { recursive: true, force: true }),
  };
}

function idle(folder: string, status: RetentionReport['status'], reason: string): SiteRetention {
  return { report: { status, merged: 0, archived: 0, pruned: 0, reason }, folder, finish: async () => true, close: async () => undefined };
}

/** A skip or a merge failure: one `warn` line, then the build folder, or `edge.retention.required`. */
function refuse(setup: RetentionSetup, site: string, folder: string, status: 'skipped' | 'failed', reason: string, cause?: unknown): SiteRetention {
  setup.warn(`warn retention ${status}: ${reason}`);
  if (setup.config.required) {
    throw new LaunchwrightError('edge.retention.required', `Retention of ${site} ${status} and edge.retention.required is true, so nothing was uploaded`, {
      ...(cause !== undefined ? { cause } : {}),
      context: { site, reason },
    });
  }
  return idle(folder, status, reason);
}

async function copyFolder(folder: string): Promise<string> {
  const copy = await mkdtemp(join(tmpdir(), 'lw-retain-'));
  try {
    await cp(folder, copy, { recursive: true });
  } catch (cause) {
    await rm(copy, { recursive: true, force: true });
    throw new LaunchwrightError('edge.retention.dir', `Cannot copy the build folder ${folder} for the merge`, { cause, context: { folder } });
  }
  return copy;
}

/** The summary line of a retained site, else undefined. */
export function retentionLine(site: string, report: RetentionReport | undefined): string | undefined {
  if (report?.status !== 'retained') return undefined;
  return `retained ${site}: merged ${report.merged}, archived ${report.archived}, pruned ${report.pruned}`;
}

/** The probe of each `edge.assets.probe` URL, in order. */
export async function probeDeploy(assets: EdgeConfig['assets'], fetchFn?: typeof fetch): Promise<ProbeResult[]> {
  const out: ProbeResult[] = [];
  for (const url of assets.probe) out.push(await probeSite(url, { prefix: assets.prefix, timeoutMs: assets.probeTimeoutMs, ...(fetchFn !== undefined ? { fetch: fetchFn } : {}) }));
  return out;
}

/** One line per probe request: `ok` or `FAIL`, the URL, the status, the content type, the location and the problem. */
export function probeLines(result: ProbeResult): string[] {
  const base = result.url.replace(/\/+$/, '');
  return result.checks.map((c) =>
    [c.ok ? 'ok  ' : 'FAIL', `${base}${c.path}`, String(c.status), c.contentType, c.location !== undefined ? `location ${c.location}` : '', c.problem !== undefined ? `(${c.problem})` : '']
      .filter((part) => part !== '')
      .join(' '),
  );
}

/** The `warn` line for a Pages folder with the asset folder and no top-level `404.html`. */
export async function pagesNotFoundWarning(folder: string, dir: string): Promise<string | undefined> {
  if ((await pathKind(join(folder, dir))) !== 'dir') return undefined;
  if ((await pathKind(join(folder, '404.html'))) === 'file') return undefined;
  return `warn ${folder} has ${dir}/ and no 404.html: Pages answers a missing chunk with the app shell; add a top-level 404.html`;
}
