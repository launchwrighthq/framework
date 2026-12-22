import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { checkBudget, type FleetPlanInput, fleetPlanner, type FleetRun, fleetSection, readPlan } from '../../../src/services/dev-fleet.mts';

const PLAN_FILE = `[shapes.small]
vram-gb = 24
suppliers = ["runpod"]

[pools.speech]
shape = "small"
services = ["speech.transcribe"]
max = 2
rent-after-seconds = 30
`;

const SHAPES = { small: { vramGb: 24, suppliers: ['runpod'] } };
const POOLS = { speech: { shape: 'small', services: ['speech.transcribe'], max: 2, warm: 1 }, chat: { shape: 'small', services: ['chat.reply'] } };
const GPU = { budget: { daily: { USD: 500 } }, fleet: { drivers: { runpod: { apiKey: 'k' } } }, plan: { shapes: SHAPES, pools: POOLS } };
const LOCAL = { name: 'test-box', vramGb: 24, gpuCount: 1, gpuName: 'Example GPU' };

function run(over: Partial<FleetRun>): FleetRun {
  return { mode: 'serve', rent: {}, environment: 'dev-test-box', codes: {}, resumeGraceSeconds: 900, ...over };
}

function input(root: string, over: Partial<FleetPlanInput>): FleetPlanInput {
  return { root, mode: 'serve', rent: {}, section: GPU, installed: ['gpu'], sectionOf: () => ({}), ...over };
}

describe('readPlan', () => {
  it('reads planFile from the project root with the inline plan over it by name', async () => {
    const root = await tmpDir();
    await writeFile(join(root, 'fleet.toml'), PLAN_FILE);
    const plan = await readPlan(root, { planFile: 'fleet.toml', plan: { pools: { chat: POOLS.chat } } });
    expect(plan).toEqual({
      shapes: { small: { 'vram-gb': 24, suppliers: ['runpod'] } },
      pools: { speech: { shape: 'small', services: ['speech.transcribe'], max: 2, 'rent-after-seconds': 30 }, chat: POOLS.chat },
    });
  });

  it('fails with gpu.fleet.plan when planFile does not exist', async () => {
    await expect(readPlan(await tmpDir(), { planFile: 'missing.toml' })).rejects.toMatchObject({ code: 'gpu.fleet.plan' });
  });
});

describe('checkBudget', () => {
  it('refuses a gpu section without a daily cap', () => {
    expect(() => checkBudget({ budget: { daily: {} } })).toThrow(expect.objectContaining({ code: 'gpu.fleet.budget' }));
    expect(() => checkBudget(GPU)).not.toThrow();
  });

  it('accepts none as the answer that a run has no daily cap', () => {
    expect(() => checkBudget({ budget: { daily: 'none' } })).not.toThrow();
    expect(() => checkBudget({ budget: { daily: 'any' } })).toThrow(expect.objectContaining({ code: 'gpu.fleet.budget' }));
  });
});

describe('fleetSection', () => {
  const plan = { shapes: SHAPES, pools: POOLS };

  it('sets the environment and the broker URL and keeps the other fleet keys', () => {
    const out = fleetSection(GPU, plan, run({ brokerUrl: 'http://127.0.0.1:4104' }));
    expect(out.fleet).toEqual({ drivers: { runpod: { apiKey: 'k' } }, environment: 'dev-test-box', brokerUrl: 'http://127.0.0.1:4104' });
    expect(out.budget).toEqual(GPU.budget);
  });

  it('rents nothing in serve mode', () => {
    const pools = (fleetSection(GPU, plan, run({})).plan as { pools: Record<string, unknown> }).pools;
    expect(pools).toEqual({ speech: { ...POOLS.speech, min: 0, max: 0, warm: 0 }, chat: { ...POOLS.chat, min: 0, max: 0, warm: 0 } });
  });

  it('raises max to the rent count and keeps the other pools at zero in rent mode', () => {
    const pools = (fleetSection(GPU, plan, run({ mode: 'rent', rent: { speech: 3 } })).plan as { pools: Record<string, unknown> }).pools;
    expect(pools).toEqual({ speech: { ...POOLS.speech, min: 3, max: 3, warm: 0 }, chat: { ...POOLS.chat, min: 0, max: 0, warm: 0 } });
  });

  it('gives local mode the host of this machine on the host network and only the local supplier', () => {
    const out = fleetSection(GPU, plan, run({ mode: 'local', localHost: LOCAL }));
    expect((out.fleet as { drivers: Record<string, unknown> }).drivers['local-docker']).toEqual({ hosts: [{ ...LOCAL, network: 'host' }] });
    expect((out.plan as { shapes: unknown }).shapes).toEqual({ small: { vramGb: 24, suppliers: ['local-docker'] } });
    expect((out.plan as { pools: Record<string, { max: number }> }).pools.speech!.max).toBe(POOLS.speech.max);
  });

  it('gives local mode the local supplier in each pool that takes its suppliers from no shape', () => {
    const pools = { speech: { ...POOLS.speech, suppliers: ['runpod'] }, chat: { group: 'chat', services: ['chat.reply'] }, shaped: POOLS.chat };
    const out = fleetSection(GPU, { shapes: SHAPES, pools }, run({ mode: 'local', localHost: LOCAL })).plan as { pools: Record<string, { suppliers?: string[] }> };
    expect(Object.values(out.pools).map((pool) => pool.suppliers)).toEqual([['local-docker'], ['local-docker'], undefined]);
  });

  describe('with card types in local mode', () => {
    const cards = { small: { 'vram-gb': 24, names: { runpod: ['Small GPU'] } }, big: { vramGb: 80, names: { runpod: ['Big GPU'] } } };
    const groups = { chat: { cards: ['any'], daily: { USD: 100 } }, video: { cards: ['big'] } };
    const pools = {
      chat: { group: 'chat', services: ['chat.reply'] },
      narrow: { group: 'chat', cards: ['small'], services: ['chat.long'] },
      video: { group: 'video', services: ['video.long'] },
    };
    const carded = { shapes: { small: { vramGb: 24, gpuNames: ['Small GPU'] } }, pools, cards, cardSets: { any: ['small', 'big'] }, groups };
    interface CardPlan {
      cards?: Record<string, unknown>;
      groups?: Record<string, unknown>;
      pools: Record<string, { cards?: string[] }>;
      shapes: Record<string, unknown>;
    }
    const planOf = (plan: Parameters<typeof fleetSection>[1], over: Partial<FleetRun> = {}): CardPlan =>
      fleetSection({ ...GPU, plan: {} }, plan, run({ mode: 'local', localHost: LOCAL, ...over })).plan as unknown as CardPlan;

    it('lets the GPU of this machine serve each group and pool whose smallest card it can replace', () => {
      const out = planOf(carded);
      expect(out.cards).toEqual({ ...cards, 'local-docker': { vramGb: 24, maxPriceMinor: 0, names: { 'local-docker': ['Example GPU'] } } });
      expect(out.groups).toEqual({ chat: { ...groups.chat, cards: ['any', 'local-docker'] }, video: groups.video });
      expect([out.pools.chat?.cards, out.pools.narrow?.cards, out.pools.video?.cards]).toEqual([undefined, ['local-docker'], undefined]);
      expect(out.shapes).toEqual({ small: { vramGb: 24, suppliers: ['local-docker'] } });
    });

    it('keeps the cards of a plan that names the GPU of this machine itself', () => {
      const own = { ...cards, desk: { vramGb: 24, names: { 'local-docker': ['Example GPU'] } } };
      const out = planOf({ ...carded, cards: own, groups: { chat: { cards: ['desk'] } } });
      expect([out.cards, out.groups]).toEqual([own, { chat: { cards: ['desk'] } }]);
    });

    it('changes no card outside local mode', () => {
      const out = planOf(carded, { mode: 'rent' });
      expect([out.cards, out.groups]).toEqual([undefined, undefined]);
    });

    it('reads the cards, card sets and groups of planFile under the inline ones', async () => {
      const root = await tmpDir();
      await writeFile(join(root, 'fleet.toml'), '[cards.small]\nvram-gb = 24\n[card-sets]\nany = ["small"]\n[groups.chat]\ncards = ["any"]\n');
      const plan = await readPlan(root, { planFile: 'fleet.toml', plan: { groups: { video: { cards: ['small'] } } } });
      expect(plan).toMatchObject({ cards: { small: { 'vram-gb': 24 } }, cardSets: { any: ['small'] }, groups: { chat: { cards: ['any'] }, video: { cards: ['small'] } } });
    });
  });

  it('turns the live settings off outside rent mode unless the project sets them', () => {
    const live = (mode: FleetRun['mode'], gpu = {}): unknown => fleetSection({ ...GPU, ...gpu }, plan, run({ mode })).live;
    expect([live('serve'), live('local'), live('rent'), live('serve', { live: true })]).toEqual([false, false, undefined, true]);
  });

  it('sets the code of a pool after a publish', () => {
    const pools = (fleetSection(GPU, plan, run({ mode: 'local', codes: { speech: 'ba9876543210' } })).plan as { pools: Record<string, { code?: string }> }).pools;
    expect([pools.speech!.code, pools.chat!.code]).toEqual(['ba9876543210', undefined]);
  });

  it('sets the resume grace of the run and keeps the other placement keys', () => {
    const out = fleetSection({ ...GPU, placement: { intervalSeconds: 10 } }, plan, run({ resumeGraceSeconds: 120 }));
    expect(out.placement).toEqual({ intervalSeconds: 10, resumeGraceSeconds: 120 });
  });

  it('selects the tailscale host join with the keys of the run', () => {
    const join = { credentialFile: '/run/example/tailnet-api-credential', loginServer: 'https://login.example.test', tags: ['tag:example-host'], keyTtlSeconds: 900 };
    const out = fleetSection(GPU, plan, run({ mode: 'rent', brokerUrl: 'https://broker.example.test', join }));
    expect((out.fleet as { join: unknown }).join).toEqual({ default: 'tailscale', drivers: { tailscale: join } });
  });

  it('puts the join keys of the run over those of the project and keeps the other ones', () => {
    const join = { credentialFile: '/run/example/credential', loginServer: 'https://login.example.test', tags: ['tag:example-host'], keyTtlSeconds: 900, apiUrl: 'https://api.example.test' };
    const project = { default: 'none', drivers: { tailscale: { keyTtlSeconds: 60, apiUrl: 'https://old.example.test' }, fake: { fail: true } } };
    const out = fleetSection({ ...GPU, fleet: { ...GPU.fleet, join: project } }, plan, run({ join }));
    expect((out.fleet as { join: unknown }).join).toEqual({ default: 'tailscale', drivers: { tailscale: join, fake: { fail: true } } });
  });

  it('leaves the host join of the project alone without a join of the run', () => {
    expect((fleetSection(GPU, plan, run({})).fleet as { join?: unknown }).join).toBeUndefined();
    const fleet = { ...GPU.fleet, join: { default: 'fake' } };
    expect((fleetSection({ ...GPU, fleet }, plan, run({})).fleet as { join: unknown }).join).toEqual({ default: 'fake' });
  });

  it('keeps a resume grace that the project sets', () => {
    const out = fleetSection({ ...GPU, placement: { resumeGraceSeconds: 60 } }, plan, run({}));
    expect(out.placement).toEqual({ resumeGraceSeconds: 60 });
  });
});

describe('fleetPlanner', () => {
  it('plans section gpu with its broker process and gives the pools of the plan', async () => {
    const plan = await fleetPlanner.plan(input(await tmpDir(), {}));
    expect([fleetPlanner.section, fleetPlanner.broker, fleetPlanner.pools(plan)]).toEqual(['gpu', 'broker', ['speech', 'chat']]);
  });

  it('refuses rent mode without a daily cap before the plan is read', async () => {
    const root = await tmpDir();
    await expect(fleetPlanner.plan(input(root, { mode: 'rent', rent: { speech: 1 }, section: { plan: GPU.plan } }))).rejects.toMatchObject({ code: 'gpu.fleet.budget' });
  });
});
