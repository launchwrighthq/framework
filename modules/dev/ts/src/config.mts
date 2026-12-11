import { posix } from 'node:path';
import { isServiceKind, SERVICE_KINDS, type ServiceKind, z } from '@launchwrighthq/kernel';
import { INSTANCE_NAME, TAILNET_LOGIN_MS } from '@launchwrighthq/tunnel';

/** A surface, service or project name: lower case, digits, `-` and `_`. */
const NAME = /^[a-z][a-z0-9_-]*$/;
/** `always`, or `<KEY> is loopback`: start the service only when that env value points at this machine. */
const WHEN = /^(always|[A-Z][A-Z0-9_]* is loopback)$/;
/** The `when` of a module process: `always`, a fleet mode test, or `<config key> is set`. */
const PROCESS_WHEN = /^(always|fleet (!=|=) (off|serve|local|rent)|[a-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)* is set)$/;
/** An env key name, as a container or a surface gets it. */
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** An S3 bucket name: 3 to 63 characters, lower case, digits, `.` and `-`, a letter or digit at each end. */
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
/** The surface of an app process: `<app>.<process>`, with the app and process names of section `apps`. */
const PROCESS_SURFACE = /^[A-Za-z0-9][A-Za-z0-9-]*\.[A-Za-z0-9][A-Za-z0-9-]*$/;
/** A git config key: `section.name` or `section.subsection.name`. */
const GIT_KEY = /^[A-Za-z][A-Za-z0-9-]*(\.[^\s=]+)?\.[A-Za-z][A-Za-z0-9-]*$/;

/** The known kinds that `lw services` writes into `.lw/compose.yml` with their defaults. The kernel holds the list. */
export { isServiceKind, SERVICE_KINDS, type ServiceKind };

/** The fleet modes of a run. */
export const FLEET_MODES = ['off', 'serve', 'local', 'rent'] as const;
export type FleetMode = (typeof FLEET_MODES)[number];

/** A pool name of a fleet plan. */
export const POOL_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

/** The ports that Telegram accepts in a webhook URL. */
export const WEBHOOK_PORTS = [443, 80, 88, 8443] as const;

/** How a surface uses a tunnel. `always` opens one when it can, `required` fails the run without one. */
export const TUNNEL_MODES = ['always', 'required', 'never'] as const;
export type TunnelMode = (typeof TUNNEL_MODES)[number];

const port = z.number().int().min(1).max(65535);
const tunnelInstance = z.string().regex(INSTANCE_NAME, 'must be a dev tailnet instance name: a-z, 0-9 and -, 1 to 30 characters');
/** The most copies of one surface. */
export const MAX_REPLICAS = 16;
const count = z.number().int().min(1).max(MAX_REPLICAS);
const record = <T extends z.ZodType>(key: RegExp, value: T) => z.record(z.string().regex(key), value);

/** One process that `lw dev` runs, keyed by the surface name. */
export const surfaceConfig = z.strictObject({
  /** The shell command. `{port}` and `{envFile}` are replaced before it starts. */
  cmd: z.string().min(1),
  /** The folder the command runs in, relative to the project root. */
  cwd: z.string().min(1).default('.'),
  /** The preferred port. The port registry gives the next free port from it. */
  port: port.optional(),
  /** The app name in env.toml `apps`. The surface then gets only the keys of that app. */
  envSlice: z.string().regex(NAME).optional(),
  tunnel: z.enum(TUNNEL_MODES).default('never'),
  /** The tunnel driver of this surface. It overrides `tunnel.default` and `--tunnel <driver>`. */
  tunnelDriver: z.string().min(1).optional(),
  /** The dev tailnet instance of the surface tunnel. Without `tunnelDriver`, the surface then opens on `tailscale`. */
  tunnelInstance: tunnelInstance.optional(),
  /** A Telegram webhook surface: its tunnel URL must use port 443, 80, 88 or 8443. */
  webhook: z.boolean().default(false),
  /** An optional surface starts only when it is named (`lw dev <name>` or `--with <name>`). */
  optional: z.boolean().default(false),
  /** Its output is not prefixed, and its exit ends the run. */
  foreground: z.boolean().default(false),
  /** The copies of the surface: `<surface>-1` to `<surface>-<n>`, one port each for a port surface. */
  count: count.optional(),
  /** The time from SIGTERM to SIGKILL on a restart and in the drain. Default: 10 000. */
  stopTimeoutMs: z.number().int().positive().optional(),
});
export type SurfaceConfig = z.infer<typeof surfaceConfig>;

/**
 * The dev keys of the surface of one app process (`<app>.<process>`)
 * or module process (`<module>.<name>`). A key given here replaces the key of the
 * process, so no key has a default.
 */
export const processSurfaceConfig = z.strictObject({
  /** The folder the process runs in, relative to the project root. Default: the app folder, or the root for a module process. */
  cwd: z
    .string()
    .min(1)
    .refine((p) => !posix.isAbsolute(p) && !/^\.\.(\/|$)/.test(posix.normalize(p)), 'must be a folder inside the project root, relative to it')
    .optional(),
  port: port.optional(),
  tunnel: z.enum(TUNNEL_MODES).optional(),
  tunnelDriver: z.string().min(1).optional(),
  tunnelInstance: tunnelInstance.optional(),
  /** The process is a GPU fleet broker that no fleet hook names: its instance gets the broker tags. */
  tunnelBroker: z.boolean().optional(),
  webhook: z.boolean().optional(),
  optional: z.boolean().optional(),
  foreground: z.boolean().optional(),
  count: count.optional(),
  stopTimeoutMs: z.number().int().positive().optional(),
});
export type ProcessSurfaceConfig = z.infer<typeof processSurfaceConfig>;

/**
 * One local service in `.lw/compose.yml`, keyed by its name. A built-in kind takes
 * `compose`, `when`, `migrate`, `image`, `port`, `optional`, `user`, `password`, `database`,
 * `vhost`, `volume` and `shmSize`, and minio takes `buckets`. Any other name needs `image`, and
 * takes `ports`, `env`, `containerEnv`, `volumes`, `health`, `when` and `optional`.
 */
export const serviceConfig = z.strictObject({
  /** The compose service name of a built-in kind. Default: the kind. */
  compose: z.string().regex(NAME).optional(),
  when: z.string().regex(WHEN, 'must be "always" or "<KEY> is loopback"').default('always'),
  /** Apply the pending migrations through @launchwrighthq/db after the service is up. Postgres only. */
  migrate: z.boolean().default(false),
  /** The image. Default per kind: postgres:17, redis:7, rabbitmq:4-management, `MINIO_IMAGE`. */
  image: z.string().min(1).optional(),
  /** The host port of a built-in kind. Default per kind: 5432, 6379, 5672, 9000 (MinIO also takes the next port for its console). */
  port: port.optional(),
  /** The user of postgres, rabbitmq and minio. Default: `lw`, and `MINIO_LOCAL` for minio. */
  user: z.string().min(1).optional(),
  /** The password of postgres, rabbitmq and minio: a local dev value, not a secret. */
  password: z.string().min(1).optional(),
  /** The postgres database. Default: the project name with `_` for `-`. */
  database: z.string().regex(/^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/).optional(),
  /** The rabbitmq virtual host. Default: `/`. */
  vhost: z.string().min(1).optional(),
  /** The compose volume of the data. Default: `<compose name>-data`. */
  volume: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/).optional(),
  /** The postgres shared memory size, such as `256m` or `1g`. Default: the Docker default. */
  shmSize: z.string().regex(/^[0-9]+[bkmg]?$/i, 'must be a size such as 256m or 1g').optional(),
  /** MinIO only: the buckets that `up` creates when the service is healthy. A bucket that exists stays. */
  buckets: z.array(z.string().regex(BUCKET, 'must be an S3 bucket name: 3 to 63 lower-case letters, digits, dots and dashes')).optional(),
  /** Container ports by name. Each gets a host port on 127.0.0.1 from the port registry. */
  ports: record(NAME, port).optional(),
  /** Keys that each surface gets. `{port.<name>}` is the host port of that container port. */
  env: record(ENV_KEY, z.string()).optional(),
  /** The env of the container. `{env.KEY}` names a key of the env file, and Compose reads its value. */
  containerEnv: record(ENV_KEY, z.string()).optional(),
  /** Named volumes by container path. `services down` keeps them. */
  volumes: record(NAME, z.string().regex(/^\//, 'must be an absolute container path')).optional(),
  /** A shell command in the container. `up` waits until it succeeds. */
  health: z.strictObject({ cmd: z.string().min(1) }).strict().optional(),
  /** An optional service starts only when `--with` or `--only` names it. */
  optional: z.boolean().default(false),
  /** Compose service keys that `.lw/compose.yml` takes as they are, such as `ulimits`. A key that lw writes itself is refused. */
  extra: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/, 'must be a compose service key'), z.unknown()).optional(),
});
export type ServiceConfig = z.infer<typeof serviceConfig>;

const IMAGE_KEYS = ['ports', 'env', 'containerEnv', 'volumes', 'health'] as const;
const KIND_KEYS = ['compose', 'migrate', 'port', 'user', 'password', 'database', 'vhost', 'volume', 'shmSize'] as const;

/** The services of section `dev` or of a module manifest, keyed by name, with the keys of each kind checked. */
export const servicesConfig = record(NAME, serviceConfig).superRefine((services, ctx) => {
  for (const [name, s] of Object.entries(services)) {
    const builtIn = isServiceKind(name);
    const refused = builtIn ? IMAGE_KEYS.filter((k) => s[k] !== undefined) : KIND_KEYS.filter((k) => (k === 'migrate' ? s.migrate : s[k] !== undefined));
    for (const key of refused) ctx.addIssue({ code: 'custom', path: [name, key], message: builtIn ? `is not a key of the built-in kind ${name}` : 'is a key of the built-in kinds only' });
    if (!builtIn && s.image === undefined) ctx.addIssue({ code: 'custom', path: [name, 'image'], message: `is required for a service outside ${SERVICE_KINDS.join(', ')}` });
    if (s.buckets !== undefined && name !== 'minio') ctx.addIssue({ code: 'custom', path: [name, 'buckets'], message: 'is a key of the minio kind only' });
  }
});

/** The tunnel modes of a module process: the surface modes, and `fleet` (`required` in `rent` mode, else `never`). */
export const PROCESS_TUNNEL_MODES = [...TUNNEL_MODES, 'fleet'] as const;

/** One process of the `[dev]` table of a module manifest. It runs as the surface `<module>.<name>`. */
export const moduleProcessConfig = z
  .strictObject({
    runtime: z.enum(['node', 'python']),
    /** A shell command. `{port}`, `{envFile}` and `{config}` are replaced. A `python` command runs with `uv run --no-sync`. */
    command: z.string().min(1),
    /** `true` gives a port from the port registry. */
    port: z.boolean().default(false),
    tunnel: z.enum(PROCESS_TUNNEL_MODES).default('never'),
    /** The tunnel driver of the process when the project config and `--tunnel` name none. */
    tunnelDriver: z.string().min(1).optional(),
    when: z.string().regex(PROCESS_WHEN, 'must be "always", "fleet != <mode>", "fleet = <mode>" or "<config key> is set"').default('always'),
    optional: z.boolean().default(false),
    /** The queue lanes the process consumes. */
    lanes: z.array(z.string().min(1)).optional(),
    /** A queue worker. With no `lanes`, it consumes every lane. */
    worker: z.boolean().default(false),
    /** The copies of the process, as `count` of an app process. */
    count: count.optional(),
  })
  .strict();
export type ModuleProcessConfig = z.infer<typeof moduleProcessConfig>;

/**
 * The fleet hook of a module manifest, `[contributes.dev_fleet]`: the commands that a run with a
 * fleet runs for the hosts of the module. Each is a Python console script with its arguments; the
 * run starts it with `uv run --no-sync` and replaces `{config}` with the config file of the run.
 * - `status` prints JSON `{"hosts": [{"id", "pool", "shape", "provider", "state"}, ...]}`.
 * - `stop` releases every host of the run and exits 0, or exits non-zero with the error on stderr.
 * - `drain`: the process of the module that ends its pass before `stop` runs.
 * - `planner`: a package export whose `fleetPlanner` plans the config section of the module for
 *   the run (`FleetPlanner`).
 */
export const moduleFleetHook = z
  .strictObject({
    status: z.string().regex(/\{config\}/, 'must hold {config}'),
    stop: z.string().regex(/\{config\}/, 'must hold {config}'),
    drain: z.string().regex(NAME).optional(),
    planner: z.string().regex(/^@?[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/, 'must be a package export').optional(),
  })
  .strict();
export type ModuleFleetHook = z.infer<typeof moduleFleetHook>;

/** The `[dev]` table of a module manifest: `[dev.processes.<name>]` and `[dev.services.<name>]`. */
export const moduleDevTable = z
  .strictObject({
    processes: record(NAME, moduleProcessConfig).default({}),
    services: servicesConfig.default({}),
  })
  .strict();
export type ModuleDevTable = z.infer<typeof moduleDevTable>;

/** One command of `dev.before`: it runs after the services and the database steps, before the surfaces. */
export const beforeConfig = z.strictObject({
  name: z.string().regex(NAME),
  cmd: z.string().min(1),
  /** The folder of the command, relative to the project root. Default: the root. */
  cwd: z.string().min(1).default('.'),
  /** An app name of env.toml: the command gets that env slice. Default: every value of the env file. */
  env: z.string().min(1).optional(),
});
export type BeforeConfig = z.infer<typeof beforeConfig>;

const nameList = z.array(z.string().min(1)).min(1);

/** The flags of a plain `lw dev`. A flag on the command line replaces its default; positional names replace `only`. */
export const devDefaults = z
  .strictObject({
    with: nameList.optional(),
    without: nameList.optional(),
    only: nameList.optional(),
    /** A tunnel driver, or `none`, as `--tunnel`. */
    tunnel: z.string().min(1).optional(),
    env: z.string().min(1).optional(),
  })
  .strict();
export type DevDefaults = z.infer<typeof devDefaults>;

/** The time `lw dev tunnel close` waits for a holder to remove its tunnel. */
const CLOSE_WAIT_MS = 10_000;
/** The budget of one `docker compose` call: 15 minutes, so an `up` can pull its images. */
export const COMPOSE_TIMEOUT_MS = 900_000;
/** The default budget of the `before` commands of a run. */
export const BEFORE_TIMEOUT_MS = 1_800_000;
/** A surface log file rotates when it passes this size. */
export const LOG_ROTATE_BYTES = 10 * 1024 * 1024;
/** The budget of one git call: a local config read or write. */
export const GIT_TIMEOUT_MS = 60_000;
/** The time between the end of a parent and the SIGKILL of the process groups that the run guard holds. */
export const KILL_AFTER_MS = 10_000;
/** The default time that the workers of a run get to drain on `lw dev reload`. */
export const DEFAULT_RELOAD_TIMEOUT_MS = 300_000;
/** The time beyond the drain that `lw dev reload` waits for the result: the migrations and the restart. */
export const RELOAD_SLACK_MS = 600_000;
/** The time `lw dev stop` waits for a run that releases no host. */
const RUN_STOP_WAIT_MS = 30_000;
/** The budget of one `ps` call that reads the start time or the command line of a pid where `/proc` is missing (macOS). */
export const PS_TIMEOUT_MS = 10_000;
/** How often a run on Windows reads its request folder, where `lw dev stop`, `reload` and `tunnel close` send no signal. */
export const REQUEST_POLL_MS = 500;
/** The grace after a gap of a `lw dev` control process, because a laptop suspends. */
export const DEV_RESUME_GRACE_SECONDS = 900;
/** A code change publishes the overlay after this much quiet. */
export const CODE_WATCH_DEBOUNCE_MS = 10_000;
/** The budget of one fleet hook call, so a `stop` can release its rented hosts. */
export const FLEET_TIMEOUT_MS = 600_000;
/** The time the `drain` process of a fleet hook gets to end its pass on a stop before the release starts. */
const CONTROL_STOP_MS = 60_000;
/** The time `lw dev stop` gives the `stop` command of a fleet hook to release the hosts and the provider to confirm. */
const RELEASE_WAIT_MS = 240_000;

const ms = z.number().int().positive();

/** The time limits and the log size of `lw dev`. Each key is in milliseconds unless its name says otherwise. */
export const devLimits = z.strictObject({
  /** The time `lw dev tunnel close` waits for a holder to remove its tunnel. */
  tunnelCloseMs: ms.default(CLOSE_WAIT_MS),
  /** The budget of one `docker compose` call of `lw dev` and `lw services`. */
  composeTimeoutMs: ms.default(COMPOSE_TIMEOUT_MS),
  /** The budget of the `before` commands of a run. */
  beforeTimeoutMs: ms.default(BEFORE_TIMEOUT_MS),
  /** A surface log file rotates when it passes this many bytes. */
  logRotateBytes: z.number().int().min(1024).default(LOG_ROTATE_BYTES),
  /** The budget of one git call of `lw dev`. */
  gitTimeoutMs: ms.default(GIT_TIMEOUT_MS),
  /** The time between the end of `lw dev` and the SIGKILL of the surface process groups that the run guard holds. */
  killAfterMs: ms.default(KILL_AFTER_MS),
  /** The time the workers get to drain on `lw dev reload` without `--timeout`. */
  reloadTimeoutMs: ms.default(DEFAULT_RELOAD_TIMEOUT_MS),
  /** The time beyond the drain that `lw dev reload` waits for the result. */
  reloadSlackMs: ms.default(RELOAD_SLACK_MS),
  /** The time `lw dev stop` waits for a run that releases no host. */
  runStopWaitMs: ms.default(RUN_STOP_WAIT_MS),
  /** The budget of one `ps` call where `/proc` is missing (macOS): the start time or the command line of a pid. */
  psTimeoutMs: ms.default(PS_TIMEOUT_MS),
  /** How often a run on Windows reads its request folder. Linux and macOS get a signal and do not poll. */
  requestPollMs: ms.default(REQUEST_POLL_MS),
  /** The time `lw dev tailnet add` and `setup` give one `tailscale up`: a login in a browser takes minutes. */
  tailnetLoginMs: ms.default(TAILNET_LOGIN_MS),
});
export type DevLimits = z.infer<typeof devLimits>;

/**
 * Config section `dev` of `launchwright.config.ts`.
 * - `project`: the compose project name and the name in `lw ps`. Default: the folder of the main checkout.
 * - `envFiles`: the env file of a run. `local` without `--env`, `named` with `--env <name>`.
 * - `services`: the built-in kinds and services of any image. `lw services` and `lw dev` start them.
 * - `surfaces`: the processes of `lw dev` beside the app processes.
 * - `processes`, `appPortBase`: the dev keys and the first preferred port of the app process surfaces.
 * - `git`, `watch`, `sleepLock`: git config on start, WSL polling, the sleep lock while renting.
 * - `remoteDbKey`, `createDatabase`, `restartOnEnvChange`: the shared database guard, the creation
 *   of the named local database, and the restart on an env file change.
 * - `before`, `failFast`: the commands before the surfaces, and the stop of a crash loop.
 * - `groups`, `defaults`: named lists of surfaces, and the flags of a plain `lw dev`.
 * - `limits`: the time limits of the commands, waits and calls of `lw dev`, and the log size.
 */
export const devConfig = z.strictObject({
  project: z.string().regex(NAME).optional(),
  envFiles: z
    .strictObject({
      local: z.string().min(1).default('.env.local'),
      named: z.string().includes('{name}').default('.env.local-{name}'),
    })
    .default({ local: '.env.local', named: '.env.local-{name}' }),
  services: servicesConfig.default({}),
  surfaces: z.record(z.string().regex(NAME), surfaceConfig).default({}),
  /** The dev keys of the app process surfaces `<app>.<process>` and the module process surfaces `<module>.<name>`. */
  processes: z.record(z.string().regex(PROCESS_SURFACE, 'must be <app>.<process> or <module>.<name>'), processSurfaceConfig).default({}),
  /** The preferred port of the first app process with `port: true`. The next one gets the next port. */
  appPortBase: port.default(4100),
  /** Keys that `lw dev` sets in the local git config of the checkout on start, for example `core.hooksPath`. */
  git: z
    .record(z.string().regex(GIT_KEY, 'must be a git config key such as core.hooksPath'), z.union([z.string(), z.boolean(), z.number()]).transform(String))
    .default({}),
  /** `polling`: `auto` polls for file changes only under WSL with the checkout on a Windows drive; `on` and `off` force it. */
  watch: z.strictObject({ polling: z.enum(['auto', 'on', 'off']).default('auto') }).prefault({}),
  /** Keep the machine awake while a surface rents machines (it has written its `LW_RENT_MARK` file). */
  sleepLock: z.boolean().default(true),
  /**
   * The env file key that allows a run on a database that is not on this machine. Without
   * `<key>=true` in the env file, `lw dev` refuses such a run with `dev.db.shared`.
   */
  remoteDbKey: z.string().regex(/^[A-Z][A-Z0-9_]*$/).default('REMOTE_DB'),
  /** Create the database that a loopback `DATABASE_URL` names when the local Postgres lacks it. */
  createDatabase: z.boolean().default(true),
  /** Restart the surfaces whose env changes when the env file of the run changes. */
  restartOnEnvChange: z.boolean().default(true),
  /**
   * The GPU fleet of a run. `mode` replaces the default mode. `rent` gives the host
   * count of each pool in `rent` mode. `watch: false` turns the code watch of the fleet planner off.
   */
  fleet: z
    .strictObject({
      mode: z.enum(FLEET_MODES).optional(),
      rent: z.record(z.string().regex(POOL_NAME), z.number().int()).optional(),
      watch: z.boolean().default(true),
      /** The quiet after a code change before the code watch publishes the overlay. */
      watchDebounceMs: ms.default(CODE_WATCH_DEBOUNCE_MS),
      /** `gpu.placement.resumeGraceSeconds` of a dev run when the project does not set it. */
      resumeGraceSeconds: z.number().int().nonnegative().default(DEV_RESUME_GRACE_SECONDS),
      /** The budget of one fleet hook call: `status`, `stop` and the publish of the code watch. */
      commandTimeoutMs: ms.default(FLEET_TIMEOUT_MS),
      /** The time the `drain` process of a fleet hook gets to end its pass on a stop. */
      controlStopMs: ms.default(CONTROL_STOP_MS),
      /** The time `lw dev stop` gives the `stop` command of a fleet hook to release the hosts. */
      releaseWaitMs: ms.default(RELEASE_WAIT_MS),
    })
    .prefault({}),
  /** Commands that run in order after the services and before the surfaces. A failure stops the run. */
  before: z.array(beforeConfig).default([]),
  /** Stop the run with `dev.surface.crashloop` when one surface exits `crashes` times within `withinMs`. Default: off. */
  failFast: z.strictObject({ crashes: z.number().int().min(1), withinMs: z.number().int().positive() }).optional(),
  /** Named lists of surfaces, apps and app processes. A group name stands for its members wherever a run takes a name. */
  groups: z.record(z.string().regex(NAME), nameList).default({}),
  defaults: devDefaults.default({}),
  limits: devLimits.prefault({}),
});
export type DevConfig = z.infer<typeof devConfig>;
