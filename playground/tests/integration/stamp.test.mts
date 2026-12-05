// One stamp: the playground API, the edge app and the console bundle,
// built with one set of LW_* variables, all report that release. The API sends it in the header,
// health, GET /version and the start line. The edge bundle sends it in the header. The console
// bundle holds it as the bundle constant of the build preset.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serveNode } from '@launchwrighthq/http';
import { parseProjectConfig, projectSections, STAMP_VARS } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { build as viteBuild } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { type Booted, bootPlayground, lw, PLAYGROUND, request } from '../support/playground.mts';

const STAMP = { version: '0.1.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07.000Z' };
const VARS: Record<string, string> = {
  [STAMP_VARS.version]: STAMP.version,
  [STAMP_VARS.release]: STAMP.release,
  [STAMP_VARS.commit]: STAMP.commit,
  [STAMP_VARS.builtAt]: STAMP.builtAt,
};
const RELEASE_HEADER = 'x-lw-release';

const open: Booted[] = [];
afterEach(async () => {
  for (const b of open.splice(0)) await b.app.shutdown();
});

/** Boots the playground on the sections that the project loader gives for `VARS`. */
async function stamped(): Promise<Booted> {
  const sections = projectSections(parseProjectConfig(projectConfig), 'local', { vars: VARS });
  const booted = await bootPlayground({ sections });
  open.push(booted);
  return booted;
}

/** The text of every JavaScript file of a build output folder. */
function bundleText(dir: string): string {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(join(dir, file), 'utf8'))
    .join('\n');
}

describe('one stamp', () => {
  it('sends the release in the API header, health and GET /version', async () => {
    const { hono } = await stamped();
    const status = await request(hono, '/status');
    expect(status.headers.get(RELEASE_HEADER)).toBe(STAMP.release);
    const health = await request(hono, '/health');
    expect(health.headers.get(RELEASE_HEADER)).toBe(STAMP.release);
    expect(await health.json()).toMatchObject({ version: STAMP.version, release: STAMP.release });
    const version = await request(hono, '/version');
    expect(version.headers.get(RELEASE_HEADER)).toBe(STAMP.release);
    expect(await version.json()).toEqual(STAMP);
  });

  it('logs one start line with the version and the release when the API listens', async () => {
    const booted = await stamped();
    serveNode(booted.hono, 0, { app: booted.app, hostname: '127.0.0.1', signals: false });
    await vi.waitFor(() => expect(booted.logs.some((l) => l.includes('"app.start"'))).toBe(true));
    const starts = booted.logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['msg'] === 'app.start');
    expect(starts).toEqual([expect.objectContaining({ version: STAMP.version, release: STAMP.release, port: expect.any(Number) })]);
  });

  it('sends the release of lw edge build in the edge app header', async () => {
    const out = join(await tmpDir(), 'edge.mjs');
    const built = lw(['edge', 'build', '--target', 'workers', '--entry', 'tests/support/edge-app.mts', '--out', out], PLAYGROUND, VARS);
    expect(built.status, built.stderr).toBe(0);
    const edge = (await import(pathToFileURL(out).href)) as { default: { fetch(req: Request, env: unknown): Promise<Response> } };
    const res = await edge.default.fetch(new Request('https://playground.test/'), {});
    expect(await res.text()).toBe('origin');
    expect(res.headers.get(RELEASE_HEADER)).toBe(STAMP.release);
  });

  describe('the console bundle', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('holds the release of the build as the bundle constant', async () => {
      for (const [key, value] of Object.entries(VARS)) vi.stubEnv(key, value);
      const outDir = await tmpDir();
      const root = join(PLAYGROUND, 'apps/console');
      await viteBuild({ root, configFile: join(root, 'vite.config.ts'), configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } });
      expect(bundleText(outDir)).toContain(STAMP.release);
    });
  });
});
