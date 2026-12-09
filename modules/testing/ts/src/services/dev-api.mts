// The part of the optional peer `@launchwrighthq/dev` that the test services use. The package
// declares the shapes itself, so a project without the dev module still reads the types of the
// package root. The typecheck of the tests assigns the real dev module to `DevApi`.
import type { ServiceKind } from '@launchwrighthq/kernel';

/** A known kind of test service. */
export type TestServiceKind = ServiceKind;

/** A test service of any image, in the form that `TestServices.up` takes. */
export interface TestImage {
  name: string;
  image: string;
  ports: Record<string, number>;
  env: Record<string, string>;
  containerEnv: Record<string, string>;
  health?: string;
}

/** Runs `docker compose` with `args`. */
export type ComposeRunner = (args: string[], opts: { cwd: string; capture: boolean; follow?: boolean }) => Promise<{ code: number; stdout: string; stderr: string }>;

/** The `lw-test` Compose project of one checkout. */
export interface TestServices {
  /** The canonical root folder of the checkout. */
  readonly root: string;
  /** The seconds that `up` waits for the health checks. */
  readonly waitSeconds: number;
  up(kinds: readonly TestServiceKind[], images?: readonly TestImage[]): Promise<Record<string, string>>;
  down(): Promise<void>;
  status(): Promise<string>;
  checkouts(): Promise<Array<{ root: string }>>;
  removeCheckout(root: string): Promise<void>;
}

export interface TestServicesOptions {
  configDir: string;
  checkout: string;
  runner?: ComposeRunner;
  waitSeconds?: number;
  lockWaitMs?: number;
}

/** The machine-wide port registry. */
export interface PortRegistry {
  claim(requests: Array<{ owner: string; port: number }>): Promise<Record<string, number>>;
  release(): Promise<void>;
}

export interface DevApi {
  TestServices: new (opts: TestServicesOptions) => TestServices;
  PortRegistry: new (file: string) => PortRegistry;
  portsFile(configDir: string): string;
  defaultConfigDir(env: Record<string, string | undefined>, home: string): string;
  /** Creates each bucket on the S3 API of a URL with the keys in its user part. A bucket that exists stays. */
  createBuckets(url: string, buckets: readonly string[]): Promise<void>;
}
