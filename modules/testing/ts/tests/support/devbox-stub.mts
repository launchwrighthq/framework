import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STUB = fileURLToPath(new URL('./devbox-stub.sh', import.meta.url));

/** What the stub client does on `devbox version`, `devbox verify` and `devbox result` (see devbox-stub.sh). */
export interface StubScenario {
  /** The release of `devbox version` and of the package `VERSION` file. Default 4.15.0. */
  version?: string;
  protocol?: number;
  stdout?: string;
  stderr?: string;
  code?: number;
  /** The checkout has no `.devbox.env`. */
  local?: boolean;
  /** The failed test files of the one step `test` in the record of `devbox result --json`. */
  failed?: string[];
  /** `devbox result` finds no record. */
  norecord?: boolean;
}

/** An installed devbox client at `<root>/node_modules/.bin/devbox` that runs devbox-stub.sh. */
export interface StubClient {
  script(s: StubScenario): Promise<void>;
  /** The environment of the last `devbox verify`, by name. */
  env(): Promise<Record<string, string>>;
  /** The arguments after `verify` of the last `devbox verify`. */
  args(): Promise<string[]>;
  ranLocally(): Promise<boolean>;
}

/** Installs the stub as the package manager installs `@launchwrighthq/devbox-client`: the command and `VERSION`. */
export async function stubClient(root: string): Promise<StubClient> {
  const modules = join(root, 'node_modules');
  const scenario = join(modules, '.devbox-stub');
  const pkg = join(modules, '@launchwrighthq', 'devbox-client');
  await mkdir(join(modules, '.bin'), { recursive: true });
  await mkdir(pkg, { recursive: true });
  await copyFile(STUB, join(modules, '.bin', 'devbox'));
  await writeFile(join(pkg, 'VERSION'), '4.15.0\n');
  return {
    async script(s) {
      await rm(scenario, { recursive: true, force: true });
      await mkdir(scenario, { recursive: true });
      await writeFile(join(pkg, 'VERSION'), `${s.version ?? '4.15.0'}\n`);
      if (s.version !== undefined) await writeFile(join(scenario, 'version'), s.version);
      if (s.protocol !== undefined) await writeFile(join(scenario, 'protocol'), String(s.protocol));
      if (s.stdout !== undefined) await writeFile(join(scenario, 'stdout'), s.stdout);
      if (s.stderr !== undefined) await writeFile(join(scenario, 'stderr'), s.stderr);
      if (s.code !== undefined) await writeFile(join(scenario, 'code'), String(s.code));
      if (s.local) await writeFile(join(scenario, 'local'), '');
      const failed = s.failed ?? [];
      const step = { name: 'test', outcome: failed.length > 0 ? 'fail' : 'pass', code: failed.length > 0 ? 1 : 0, failed_files: failed };
      await writeFile(join(scenario, 'json'), `${JSON.stringify({ run: 'r1', at: null, client: '4.15.0', branch: 'main', commit: 'abc1234', target: 'lan1', scope: 'full', complete: true, steps: [step] })}\n`);
      if (s.norecord) await writeFile(join(scenario, 'norecord'), '');
    },
    async env() {
      const text = await readFile(join(scenario, 'env'), 'utf8');
      return Object.fromEntries(text.split('\n').flatMap((line) => (line.includes('=') ? [[line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]] : [])));
    },
    async args() {
      const text = await readFile(join(scenario, 'args'), 'utf8');
      return text.split('\n').filter((line) => line !== '');
    },
    async ranLocally() {
      return readFile(join(scenario, 'ran-locally')).then(
        () => true,
        (err: NodeJS.ErrnoException) => {
          if (err.code === 'ENOENT') return false;
          throw err;
        },
      );
    },
  };
}
