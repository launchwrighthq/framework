import { isDeepStrictEqual } from 'node:util';
import { isServiceKind, SERVICE_KINDS, z } from '@launchwrighthq/kernel';
import { type RuleValues, ruleValues } from './services/rule-values.mts';

/** The preset values. The parsed section holds them, so `{{lw:testing.<key>}}` renders them in the rule file. */
const RULE_VALUES: RuleValues = ruleValues();

/**
 * One schema per preset value. A project leaves the key out: a value that differs from the preset
 * fails, and the preset value itself passes, so a parsed section parses again.
 */
function fixedKeys(): { [K in keyof RuleValues]: z.ZodOptional<z.ZodUnknown> } {
  const fixed = (key: keyof RuleValues): z.ZodOptional<z.ZodUnknown> =>
    z
      .unknown()
      .refine((v) => v === undefined || isDeepStrictEqual(v, RULE_VALUES[key]), 'is a fixed value of the testing preset (spec 2.8.3, 2.15); remove the key')
      .optional();
  return Object.fromEntries(Object.keys(RULE_VALUES).map((k) => [k, fixed(k as keyof RuleValues)])) as { [K in keyof RuleValues]: z.ZodOptional<z.ZodUnknown> };
}

/** A path that devbox reads from `.devbox/config.env`: relative to the project root, or under `~/`. */
const devboxPath = z
  .string()
  .regex(/^(?:~\/)?(?![-/])(?!(?:.*\/)?\.\.(?:\/|$))[A-Za-z0-9._+@/-]+$/, 'is no path that devbox allows: letters, digits and . _ + @ / -, no .., no leading / or -');

const envName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'is no env name: letters, digits and _, not first a digit');

/** The name parts that mark a credential. `testing.passEnv` refuses a name with one. */
const SECRET_PARTS = ['SECRET', 'TOKEN', 'PASSWORD', 'KEY'];

/** True when a part of `name` between underscores is a credential word, such as `API_KEY`. */
export function secretShaped(name: string): boolean {
  return name.toUpperCase().split('_').some((part) => SECRET_PARTS.includes(part));
}

const serviceName = z.string().regex(/^[a-z][a-z0-9_-]*$/, 'is no service name: lower case, digits, - and _');

/**
 * A test service of any image, as a `dev.services` entry of one. `ports` maps a name to a
 * container port, and each gets a host port. `env` gives the run its keys, with `{port.<name>}` as
 * that host port. `containerEnv` holds plain values. `health` is a shell command in the container.
 */
export const testImageService = z
  .strictObject({
    name: serviceName.refine((name) => !isServiceKind(name), 'is a known kind: list it by name, with no image'),
    image: z.string().min(1),
    ports: z.record(serviceName, z.number().int().min(1).max(65535)).default({}),
    env: z.record(envName, z.string()).default({}),
    containerEnv: z.record(envName, z.string().refine((v) => !v.includes('{env.'), 'reads no env file in a test run')).default({}),
    health: z.strictObject({ cmd: z.string().min(1) }).strict().optional(),
  })
  .strict();
export type TestImageService = z.infer<typeof testImageService>;

/** What `lw test targets sync` adds to a step that it writes to `.devbox/steps`. */
const devboxStepAttributes = z
  .strictObject({
    after: z.array(z.string().regex(/^[a-z0-9][a-z0-9:_-]*$/, 'is no devbox step name: lower case, digits, :, _ and -')),
    memory: z.string().regex(/^[1-9][0-9]*[KMG]$/, 'is no size such as 2G'),
    workers: z.number().int().min(1).max(9999),
    /** A command that runs in the folder of a test step before its runner. */
    prepare: z.string().regex(/^\S(?:.*\S)?$/, 'is no one-line command'),
    /** The test services that the tests of the step use. The list replaces what the manifests give. */
    services: z.array(z.enum(SERVICE_KINDS)),
  })
  .partial();
export type DevboxStepAttributes = z.infer<typeof devboxStepAttributes>;

/**
 * Config section `testing`. Both target defaults are `local`, so a new project needs
 * no devbox host. The parsed section also holds the preset values of `ruleValues()`.
 */
export const testingConfig = z.strictObject({
  targets: z
    .strictObject({
      /** The target of `lw test`. */
      default: z.string().min(1).default('local'),
      /** The target of `lw verify`, which runs the gate, and of `lw test exec`. */
      full: z.string().min(1).default('local'),
      /**
       * The settings of both devbox targets. `version` pins the client: `lw test targets sync` puts
       * `@launchwrighthq/devbox-client` at the tag `v<version>` in the devDependencies.
       */
      devbox: z
        .strictObject({
          version: z.string().regex(/^\d+\.\d+\.\d+$/),
          /** The shell command of `lw test` in the devbox workspace, for a run with a runner flag such as `--tier`. Default: `npx lw test`. */
          command: z.string().min(1),
          wantTokens: z.number().int().positive(),
          minTokens: z.number().int().positive(),
          /**
           * `DEVBOX_SETUP_OUTPUTS`: the paths that the install writes beyond the `node_modules` and `.venv`
           * that devbox knows and the Playwright browsers, such as a folder of a postinstall script. Relative to the project root, or under `~/`.
           */
          setupOutputs: z.array(devboxPath),
          /**
           * A command that `DEVBOX_SETUP` runs before `devbox_install_locks`. devbox never syncs
           * `vendor/`, so a project restores its vendored packages here before the lockfile install.
           */
          prepare: z.string().min(1),
          /** A command that `DEVBOX_SETUP` runs after `devbox_install_locks`. */
          setup: z.string().min(1),
          /** Files that `DEVBOX_SETUP_INPUTS` adds to the lockfiles: a change to one runs the setup again. */
          setupInputs: z.array(devboxPath),
          /** `DEVBOX_FORWARD_ENV`: the names of the variables that the devbox client passes from this shell to the workspace. */
          forwardEnv: z.array(envName),
          /**
           * `DEVBOX_GIT_OBJECTS`: the git objects the workspace receives. From devbox 4.16.0 it gets
           * none, and a test that reads an object, such as `git rev-parse HEAD:<dir>`, fails; `head` sends the current commit.
           */
          gitObjects: z.enum(['none', 'head']),
          /**
           * `NAME=value` words that `DEVBOX_ENVIRONMENT` exports after its own, for each step. The
           * file is committed, so a credential-shaped name is refused.
           */
          environment: z.array(
            z
              .string()
              .regex(/^[A-Za-z_][A-Za-z0-9_]*=\S*$/, 'is no NAME=value word with no space')
              .refine((word) => !secretShaped(word.split('=')[0] as string), 'names a credential (a SECRET, TOKEN, PASSWORD or KEY part); .devbox/config.env is committed'),
          ),
          /**
           * Attributes of the generated steps of `.devbox/steps`, by step name, or by a prefix that
           * ends in `*`, such as `ts:*`. A later entry wins, and the `after` lists add up.
           */
          steps: z.record(z.string().regex(/^[a-z0-9][a-z0-9:_-]*\*?$/, 'is no devbox step name, with an optional * at the end'), devboxStepAttributes),
        })
        .partial()
        .strict()
        .optional(),
      /** `target`: a deployed target of the developer's `DEVBOX_TARGETS`. */
      'devbox-ssh': z.strictObject({ target: z.string().min(1) }).partial().strict().optional(),
      'devbox-runpod': z
        .strictObject({
          cpus: z.union([z.literal(4), z.literal(8), z.literal(16), z.literal(32)]),
          maxHourly: z.number().positive().max(5),
          idleSeconds: z.number().int().positive(),
          regions: z.array(z.string().min(1)),
          image: z.string().min(1),
          /** `DEVBOX_PROVISION`: a command that the pod runs as root before `DEVBOX_SETUP`, to install system packages. */
          provision: z.string().min(1),
        })
        .partial()
        .optional(),
      actions: z.strictObject({ workflow: z.string().min(1).default('gate.yml'), ref: z.string().min(1).optional() }).optional(),
      fake: z.strictObject({ code: z.number().int(), output: z.array(z.string()), record: z.unknown(), infra: z.strictObject({ code: z.string().min(1), message: z.string().min(1) }) }).partial().optional(),
    })
    .strict()
    .default({ default: 'local', full: 'local' }),
  /** A fixed run seed. `LW_TEST_SEED` and `--seed` win over it. */
  seed: z.number().int().min(1).max(2 ** 31 - 1).optional(),
  /** A worker count override, the same as `LW_TEST_WORKERS`. 0 means serial. */
  workers: z.number().int().min(0).optional(),
  /** Folders from the project root that `lw test` does not plan: their packages, test files and changed files. */
  exclude: z.array(z.string().min(1)).default([]),
  /**
   * The binaries that an integration test of a test root without `module.toml` may start, such as
   * `git` or `uv>=0.5`. A module test keeps the list of its `module.toml`. `DEVBOX_REQUIRES` lists both.
   */
  binaries: z.array(z.string().min(1)).default([]),
  /**
   * Test services beyond those of the module manifests: a known kind by name, or a service of any
   * image. `targets sync` and a local run start a known kind. Only a local run starts an image.
   */
  services: z
    .array(z.union([z.enum(SERVICE_KINDS), testImageService]))
    .default([])
    .refine((list) => new Set(list.map((s) => (typeof s === 'string' ? s : s.name))).size === list.length, 'names a service twice'),
  /** S3 buckets that a run creates on its MinIO when it starts or finds the services. MinIO comes from `services` or a module manifest. */
  buckets: z.array(z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'is no S3 bucket name: 3 to 63 lower-case letters, digits, dots and dashes')).default([]),
  /** The seconds that a local start of the test services waits for their health checks. */
  servicesWaitSeconds: z.number().int().positive().default(30),
  /** The time a second checkout waits for the compose lock of the test services: longer than one start. */
  servicesLockWaitMs: z.number().int().positive().default(120_000),
  /** A worker cap per pytest marker. `lw test` runs the tests of each marker in a pytest pass of their own. */
  workerCaps: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'is no pytest marker name'), z.number().int().positive()).default({}),
  /** Env names that the worker env of a test keeps. The wipe exists to keep developer secrets out of tests. */
  passEnv: z
    .array(envName.refine((name) => !secretShaped(name), 'looks like a credential (a SECRET, TOKEN, PASSWORD or KEY part); a test reads a fake value, never a developer secret'))
    .default([]),
  ...fixedKeys(),
}).transform((cfg) => ({ ...cfg, ...RULE_VALUES }));
export type TestingConfig = z.infer<typeof testingConfig>;
