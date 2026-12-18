import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { loadEnvironments, parseEnvironments, pickEnvironment } from '../../../src/index.mts';

const TWO = `
[environments.production]
branch = "main"
runner = "ubicloud-standard-4"
targets = ["control", "web"]

[[environments.production.steps]]
kind = "images"
registry = "ghcr"

[[environments.production.steps]]
kind = "release"

[environments.staging]
branch = "staging"
extends = "production"
targets = ["staging"]
`;

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof LaunchwrightError) return `${e.code}: ${e.message}`;
    throw e;
  }
  return 'no error';
}

describe('parseEnvironments', () => {
  it('copies the steps and runner of the base environment and keeps its own targets and branch', () => {
    const file = parseEnvironments(TWO);
    expect(file.environments.staging).toEqual({
      name: 'staging',
      branch: 'staging',
      runner: 'ubicloud-standard-4',
      targets: ['staging'],
      steps: [
        { kind: 'images', name: 'images', settings: { registry: 'ghcr' } },
        { kind: 'release', name: 'release', settings: {} },
      ],
    });
    expect(file.environments.production?.targets).toEqual(['control', 'web']);
  });

  it('never copies the branch of the base environment', () => {
    const file = parseEnvironments(`${TWO}\n[environments.preview]\nextends = "production"\n`);
    expect(file.environments.preview?.branch).toBeUndefined();
  });

  it('defaults the step name to its kind and the runner to github', () => {
    const file = parseEnvironments('[environments.dev]\n[[environments.dev.steps]]\nkind = "command"\nname = "seed"\nrun = "pnpm seed"\n');
    expect(file.environments.dev).toEqual({ name: 'dev', runner: 'github', targets: [], steps: [{ kind: 'command', name: 'seed', settings: { run: 'pnpm seed' } }] });
  });

  it('refuses two steps of one name and names the environment and the field', () => {
    const text = '[environments.production]\n[[environments.production.steps]]\nkind = "command"\n[[environments.production.steps]]\nkind = "command"\n';
    expect(codeOf(() => parseEnvironments(text, 'deploy/environments.toml'))).toBe(
      'deploy.environments.invalid: deploy/environments.toml: environments.production.steps.1.name: step name command is taken; give each step of one kind its own name',
    );
  });

  it('refuses an unknown field and names it', () => {
    expect(codeOf(() => parseEnvironments('[environments.production]\nbrnch = "main"\n', 'env.toml'))).toMatch(/^deploy\.environments\.invalid: env\.toml: environments\.production(\.brnch)?: /);
  });

  it('refuses a runner that is neither github nor a ubicloud label', () => {
    expect(codeOf(() => parseEnvironments('[environments.production]\nrunner = "self-hosted"\n[[environments.production.steps]]\nkind = "verify"\n', 'f.toml'))).toBe(
      'deploy.environments.invalid: f.toml: environments.production.runner: must be github or a ubicloud-* label',
    );
  });

  it('refuses an extends cycle and names the chain', () => {
    const text = '[environments.a]\nextends = "b"\n[environments.b]\nextends = "a"\n';
    expect(codeOf(() => parseEnvironments(text, 'f.toml'))).toBe('deploy.environments.invalid: f.toml: environments.b.extends: forms a cycle: a -> b -> a');
  });

  it('refuses an extends of an unknown environment', () => {
    expect(codeOf(() => parseEnvironments('[environments.a]\nextends = "prod"\n', 'f.toml'))).toBe('deploy.environments.invalid: f.toml: environments.a.extends: names prod, which is not an environment (known: a)');
  });

  it('refuses an environment without steps', () => {
    expect(codeOf(() => parseEnvironments('[environments.a]\nbranch = "main"\n', 'f.toml'))).toBe('deploy.environments.invalid: f.toml: environments.a.steps: the environment has no step');
  });
});

describe('parseEnvironments step targets', () => {
  const SCOPED = '[environments.production]\ntargets = ["production", "gateways"]\n[[environments.production.steps]]\nkind = "host-script"\nname = "gateways-install"\ntargets = ["gateways"]\nscripts = []\n';

  it('keeps the targets of a step apart from its settings', () => {
    expect(parseEnvironments(SCOPED).environments.production?.steps).toEqual([{ kind: 'host-script', name: 'gateways-install', settings: { scripts: [] }, targets: ['gateways'] }]);
  });

  it('refuses a step target that the environment lacks with deploy.step.targets', () => {
    expect(codeOf(() => parseEnvironments(SCOPED.replace('targets = ["gateways"]', 'targets = ["gatways"]'), 'f.toml'))).toBe(
      'deploy.step.targets: f.toml: environment production step gateways-install names targets gatways, which the environment lacks (targets: production, gateways)',
    );
  });

  it('checks the step targets of a base environment against the targets of the one that extends it', () => {
    expect(codeOf(() => parseEnvironments(`${SCOPED}[environments.staging]\nextends = "production"\ntargets = ["staging"]\n`, 'f.toml'))).toMatch(/^deploy\.step\.targets: f\.toml: environment staging step gateways-install names targets gateways/);
  });
});

describe('parseEnvironments migrations', () => {
  const RELEASE_MIGRATE = '[[environments.production.steps]]\nkind = "release"\n[environments.production.steps.migrate]\nservice = "api"\ncommand = ["node", "migrate.mjs"]\n';

  it('refuses a migrate step beside a release step with a migrate table', () => {
    const text = `[environments.production]\n[[environments.production.steps]]\nkind = "migrate"\n${RELEASE_MIGRATE}`;
    expect(codeOf(() => parseEnvironments(text, 'f.toml'))).toBe(
      'deploy.environments.migrate: f.toml: environment production runs migrations twice: step migrate and the migrate table of step release. Keep one of them.',
    );
  });

  it('keeps the migrate table of a release step in its settings', () => {
    expect(parseEnvironments(`[environments.production]\n${RELEASE_MIGRATE}`).environments.production?.steps).toEqual([
      { kind: 'release', name: 'release', settings: { migrate: { service: 'api', command: ['node', 'migrate.mjs'] } } },
    ]);
  });
});

describe('parseEnvironments step messages', () => {
  const SEED = '[environments.production]\n[[environments.production.steps]]\nkind = "command"\nname = "seed-tags"\nrun = "npx lw seed tags"\n';

  it('keeps title, start, done and failed apart from the settings of the step factory', () => {
    const text = `${SEED}title = "Seeding tags"\nstart = "Starting seeding.."\ndone = "Seeded categories successfully"\nfailed = "Seeding failed"\n`;
    expect(parseEnvironments(text).environments.production?.steps).toEqual([
      { kind: 'command', name: 'seed-tags', settings: { run: 'npx lw seed tags' }, messages: { title: 'Seeding tags', start: 'Starting seeding..', done: 'Seeded categories successfully', failed: 'Seeding failed' } },
    ]);
  });

  it.each([
    ['an empty title', 'title = ""', 'title'],
    ['a title of 121 characters', `title = "${'t'.repeat(121)}"`, 'title'],
    ['a start text of two lines', 'start = "one\\ntwo"', 'start'],
    ['a done field that is no text', 'done = 3', 'done'],
  ])('refuses %s and names the step', (_case, line, field) => {
    expect(codeOf(() => parseEnvironments(`${SEED}${line}\n`, 'f.toml'))).toBe(`deploy.environments.invalid: f.toml: environments.production.steps.0.${field}: step seed-tags: ${field} must be one line of 1 to 120 characters`);
  });

  it('takes a title of 120 characters', () => {
    const title = 't'.repeat(120);
    expect(parseEnvironments(`${SEED}title = "${title}"\n`).environments.production?.steps[0]?.messages).toEqual({ title });
  });
});

describe('pickEnvironment', () => {
  it('names the known environments for an unknown name', () => {
    expect(codeOf(() => pickEnvironment(parseEnvironments(TWO, 'f.toml'), 'prod'))).toBe('deploy.environments.unknown: f.toml has no environment prod (known: production, staging)');
  });
});

describe('loadEnvironments', () => {
  it('reads the file from disk', async () => {
    const dir = await tmpDir();
    await mkdir(join(dir, 'deploy'));
    await writeFile(join(dir, 'deploy', 'environments.toml'), TWO);
    expect(Object.keys((await loadEnvironments(join(dir, 'deploy', 'environments.toml'))).environments)).toEqual(['production', 'staging']);
  });

  it('names the path of a missing file', async () => {
    const path = join(await tmpDir(), 'environments.toml');
    await expect(loadEnvironments(path)).rejects.toMatchObject({ code: 'deploy.environments.missing', context: { file: path } });
  });
});
