import { LaunchwrightError } from '@launchwrighthq/kernel';
import { EXTRA_LABEL, REPO_DIGESTS_TEMPLATE } from '../services/compose.mts';
import type { ExecOptions, ExecResult, SshClient, SshHost, SshSession } from '../services/ssh.mts';

interface Running {
  release: string;
  /** The repository and the digest of the first app service. */
  repo: string;
  digest: string;
  services: string[];
  /** The repository and the digest each app service runs. */
  byService: Record<string, { repo: string; digest: string }>;
}

/** The image id that the fake host gives the image of a digest. */
const imageId = (digest: string): string => `img-${digest.slice(7, 19)}`;

const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '' });
const fail = (stderr: string, code = 1): ExecResult => ({ code, stdout: '', stderr });

/** The values inside single quotes of a shell line, in order. */
/** The prefix of a command that `rootSession` runs as root. */
const ROOT_PREFIX = 'sudo -n bash -c ';

/** The start of the shell line of a one-off run of a service. */
const ONCE_RUN = /^cd '[^']*' && docker compose -p '[^']*' -f '[^']*' run --rm --no-deps -T --name /;

function quoted(command: string): string[] {
  return [...command.matchAll(/'((?:[^']|'\\'')*)'/g)].map((m) => (m[1] as string).replaceAll(`'\\''`, "'"));
}

/**
 * A Docker host in memory that answers the commands the `compose-ssh` target sends: file writes,
 * `docker compose pull|up|exec`, `docker image inspect`, the container listing, `curl` health
 * probes and `cat` of the release files. It also answers the `monitoring` stack target: a file
 * test with `if [ -e ]`, `rm -f` and `docker compose --project-name <p> up -d`. A `test -e` of a
 * mount source passes for a path in `files`, and `ip -o addr show` lists `addresses`. Tests steer it:
 * - `pullAs`: the digest a pull yields instead of the pinned one (a bad mirror);
 * - `pullAsRepo`: the same for the images of one repository only, by repository;
 * - `runAs`: the digest that `up` runs for a pinned image instead of the pulled one, by reference;
 * - `unhealthyDigests`: running one of these digests fails the health probe;
 * - `failPull`: a pull exits 1;
 * - `versionBody`: the body of `GET /version`, or null for a 404.
 */
export class FakeDockerHost {
  readonly files = new Map<string, string>();
  readonly commands: string[] = [];
  readonly stdins: string[] = [];
  /** Pulled images: pinned reference to the digest the pull yielded. */
  readonly pulled = new Map<string, string>();
  running: Running | null = null;
  pullAs: string | null = null;
  readonly pullAsRepo = new Map<string, string>();
  readonly runAs = new Map<string, string>();
  readonly unhealthyDigests = new Set<string>();
  failPull = false;
  /** The scripts that `cd <dir> && bash ./<name>` ran, as command lines, in order. */
  readonly scriptRuns: string[] = [];
  /** A script of this name exits 3. */
  failScript: string | null = null;
  /** The body that the app answers on `GET /version`. Null: the route answers 404. */
  versionBody: string | null = null;
  /** Stacks started with `cd <dir> && docker compose --project-name <p> up -d`: project to folder. */
  readonly stacks = new Map<string, string>();
  /** The `sudo -n systemctl ...` lines the host ran, in order. */
  readonly units: string[] = [];
  /** The addresses that `ip -o addr show` lists. A test adds a LAN or tailnet address. */
  readonly addresses = new Set(['127.0.0.1', '::1']);
  /** The folders that `test -d` finds. The node prepare script and `mkdir -p` add one. */
  readonly dirs = new Set<string>();
  /** The Docker versions the host reports, or null when Docker is not installed. The prepare script sets it. */
  docker: { engine: string; compose: string } | null = null;
  /** When true, `docker compose version` fails even after the install: the plugin is broken. */
  brokenCompose = false;
  /** Each `docker login --password-stdin`: `<registry> <user>`. The password stays in `stdins`. */
  readonly logins: string[] = [];
  /** The password that `docker login` accepts. Another password exits 1. */
  registryPassword: string | null = null;

  /** The commands that came wrapped in `sudo -n bash -c`, unwrapped. The host runs each as it runs a plain one. */
  readonly rootCommands: string[] = [];

  /** Each `docker compose run --rm` line of a one-off run, in order. */
  readonly onceRuns: string[] = [];
  /** The output lines of each one-off run. */
  onceOutput: string[] = [];
  /** The exit code of each one-off run. */
  onceExit = 0;
  /** When true, a one-off run ends only when `docker rm -f` removes its container. */
  onceHangs = false;
  /** The containers that `docker rm -f` removed, by name. */
  readonly removed: string[] = [];
  /** The one-off run that the last exec started and that waits for its removal, by container name. */
  private holding: string | null = null;
  private readonly waiting = new Map<string, () => void>();

  /**
   * Runs a command as an SSH session does: a hanging one-off run waits for the `docker rm -f` of
   * its container, then `onOutput` gets the stdout and the stderr of the result.
   */
  async run(command: string, opts: ExecOptions = {}): Promise<ExecResult> {
    this.holding = null;
    const r = this.exec(command, opts.stdin);
    const held = this.holding as string | null;
    if (held !== null) await new Promise<void>((resolve) => this.waiting.set(held, resolve));
    if (r.stdout !== '') opts.onOutput?.(r.stdout, 'stdout');
    if (r.stderr !== '') opts.onOutput?.(r.stderr, 'stderr');
    return r;
  }

  /** A one-off run: `cd <dir> && docker compose -p <p> -f <file> run --rm --no-deps -T --name <name> <service> <args>`. */
  private onceRun(command: string, q: string[]): ExecResult {
    const compose = this.compose(q[2] as string);
    if (!compose) return fail('no such file');
    if (!compose.services.includes(q[4] as string)) return fail(`no such service: ${q[4]}`);
    this.onceRuns.push(command);
    if (this.onceHangs) {
      this.holding = q[3] as string;
      return fail('', 137);
    }
    return { code: this.onceExit, stdout: this.onceOutput.map((l) => `${l}\n`).join(''), stderr: '' };
  }

  exec(command: string, stdin?: string): ExecResult {
    if (command.startsWith(ROOT_PREFIX)) {
      const inner = quoted(command.slice(ROOT_PREFIX.length))[0] as string;
      this.rootCommands.push(inner);
      return this.exec(inner, stdin);
    }
    this.commands.push(command);
    if (stdin !== undefined) this.stdins.push(stdin);
    const q = quoted(command);
    if (command.startsWith('mkdir -p ')) {
      this.dirs.add(q[0] as string);
      return ok();
    }
    if (ONCE_RUN.test(command)) return this.onceRun(command, q);
    if (command.startsWith('docker rm -f ')) {
      this.removed.push(q[0] as string);
      this.waiting.get(q[0] as string)?.();
      return ok();
    }
    if (command === 'docker --version') return this.docker ? ok(`Docker version ${this.docker.engine}, build fakebuild\n`) : fail('bash: docker: command not found', 127);
    if (command === 'docker compose version --short') return this.docker ? ok(`${this.docker.compose}\n`) : fail('docker: command not found', 127);
    if (command === 'docker compose version') return this.docker && !this.brokenCompose ? ok(`Docker Compose version v${this.docker.compose}\n`) : fail('docker: command not found', 127);
    if (command.startsWith('test -d ')) return this.dirs.has(q[0] as string) ? ok() : fail('', 1);
    if (command.startsWith('docker login ') && command.endsWith(' --password-stdin')) {
      if (this.registryPassword !== null && stdin !== this.registryPassword) return fail('Error response from daemon: denied: denied');
      this.logins.push(`${q[0]} ${q[1]}`);
      return ok('Login Succeeded\n');
    }
    if (command.startsWith('sudo -n bash ')) {
      this.docker = { engine: q[1] as string, compose: q[2] as string };
      this.dirs.add(q[3] as string);
      return ok(`Docker Compose version v${q[2]}\n`);
    }
    if (/^umask 0[0-7]{2} && cat > /.test(command)) {
      this.files.set(q[2] as string, stdin ?? '');
      return ok();
    }
    if (command.startsWith('cat ')) return ok(this.files.get(q[0] as string) ?? '');
    if (command.startsWith('sed -n ')) {
      const text = this.files.get(q[1] as string);
      if (text === undefined) return fail(`sed: can't read ${q[1]}: No such file or directory`, 2);
      return ok(text.split('\n').flatMap((l) => /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(l)?.[1] ?? []).map((k) => `${k}\n`).join(''));
    }
    if (command.startsWith('sudo -n systemctl ')) {
      this.units.push(command);
      return ok();
    }
    if (command.startsWith('if [ -e ')) return ok(this.files.get(q[0] as string) ?? '');
    if (command.startsWith('test -e ')) return this.files.has(q[0] as string) ? ok() : fail('', 1);
    if (command === 'ip -o addr show') {
      return ok([...this.addresses].map((a, i) => `${i + 1}: eth0    ${a.includes(':') ? 'inet6' : 'inet'} ${a}/24 scope global eth0\\       valid_lft forever preferred_lft forever\n`).join(''));
    }
    if (command.startsWith('rm -f ')) {
      for (const path of q) this.files.delete(path);
      return ok();
    }
    if (command.includes(' --project-name ') && command.endsWith(' up -d --remove-orphans')) {
      this.stacks.set(q.at(-1) as string, q[0] as string);
      return ok();
    }
    if (command.startsWith('docker compose ') && command.endsWith(' pull --quiet')) {
      if (this.failPull) return fail('Error response from daemon: manifest unknown');
      const compose = this.compose(q[1] as string);
      if (!compose) return fail('no such file');
      for (const image of compose.images) {
        const [repo, pinned] = image.split('@') as [string, string];
        this.pulled.set(image, this.pullAsRepo.get(repo) ?? this.pullAs ?? pinned);
      }
      return ok();
    }
    if (/^cd '[^']*' && (sudo -n )?(env [^\n]* )?bash '\.\//.test(command)) {
      this.scriptRuns.push(command);
      const script = /bash '(\.\/[^']*)'/.exec(command)?.[1];
      return this.scriptResult(script ?? '');
    }
    if (command.includes(' up -d --remove-orphans')) {
      const file = q[2] as string;
      const dir = q[0] as string;
      const compose = this.compose(file);
      if (!compose) return fail('no such file');
      const byService: Running['byService'] = {};
      for (const [name, image] of Object.entries(compose.imageOf)) {
        const digest = this.pulled.get(image);
        if (!digest) return fail(`image ${image} is not pulled`);
        byService[name] = { repo: image.split('@')[0] as string, digest: this.runAs.get(image) ?? digest };
      }
      const first = byService[compose.services[0] ?? ''];
      if (!first) return fail('no app service');
      if (command.includes('if [ -f current ]') && this.files.has(`${dir}/current`)) this.files.set(`${dir}/previous`, this.files.get(`${dir}/current`) as string);
      const release = q.at(-1) as string;
      this.running = { release, repo: first.repo, digest: first.digest, services: compose.services, byService };
      this.files.set(`${dir}/current`, release);
      return ok();
    }
    if (command.includes(' exec -T caddy caddy reload ')) return ok();
    if (command.startsWith(`docker image inspect --format '${REPO_DIGESTS_TEMPLATE}'`)) {
      const ref = q[1] as string;
      const digest = this.pulled.get(ref);
      return digest ? ok(`${ref.split('@')[0]}@${digest}\n`) : fail(`Error: No such image: ${ref}`);
    }
    if (command.startsWith('for c in $(docker ps -aq')) {
      if (!this.running) return ok();
      const r = this.running;
      return ok(
        r.services
          .map((s) => {
            const digest = r.byService[s]?.digest ?? r.digest;
            return `${s}|running|${this.unhealthyDigests.has(digest) ? 'unhealthy' : 'healthy'}|${imageId(digest)}\n`;
          })
          .join(''),
      );
    }
    if (command.startsWith('docker image inspect --format \'{{.Id}}|')) {
      if (!this.running) return ok();
      const ids = new Map(Object.values(this.running.byService).map((i) => [imageId(i.digest), `${i.repo}@${i.digest}`]));
      return ok(q.slice(1).flatMap((id) => (ids.has(id) ? [`${id}|${ids.get(id)}\n`] : [])).join(''));
    }
    if (command.startsWith('curl ')) {
      if (!this.running || Object.values(this.running.byService).some((i) => this.unhealthyDigests.has(i.digest))) return fail('curl: (22) The requested URL returned error: 503', 22);
      if (/\/version'$/.test(command)) return this.versionBody === null ? fail('curl: (22) The requested URL returned error: 404', 22) : ok(this.versionBody);
      return ok();
    }
    return fail(`fake docker host: unknown command: ${command}`, 127);
  }

  /** Stdout that a successful run of a host script adds, by script file name, such as `lw-output key=value` lines. */
  readonly prints = new Map<string, string>();
  /** A file that a successful run of a host script makes, by script file name. */
  readonly makes = new Map<string, string>();

  /** The result of a run of host script `script` (`./<name>`): exit 3 for `failScript`, else its line, its prints and its made file. */
  private scriptResult(script: string): ExecResult {
    const name = script.slice(2);
    if (this.failScript !== null && name === this.failScript) return fail(`${this.failScript} failed`, 3);
    const made = this.makes.get(name);
    if (made !== undefined) this.files.set(made, '');
    return ok(`ran ${script}\n${this.prints.get(name) ?? ''}`);
  }

  private compose(path: string): { images: string[]; services: string[]; imageOf: Record<string, string> } | null {
    const text = this.files.get(path);
    if (!text) return null;
    const doc = JSON.parse(text) as { services: Record<string, { image: string; labels?: Record<string, string> }> };
    const app = Object.entries(doc.services).filter(([name, s]) => name !== 'caddy' && s.labels?.[EXTRA_LABEL] !== 'true');
    return { images: [...new Set(app.map(([, s]) => s.image))], services: app.map(([name]) => name), imageOf: Object.fromEntries(app.map(([name, s]) => [name, s.image])) };
  }
}

/** An SSH client whose hosts are FakeDockerHosts, by host name. An unknown host fails to connect. */
export class FakeSshClient implements SshClient {
  readonly hosts = new Map<string, FakeDockerHost>();
  readonly connects: SshHost[] = [];

  constructor(hosts: string[] = []) {
    for (const h of hosts) this.hosts.set(h, new FakeDockerHost());
  }

  host(name: string): FakeDockerHost {
    const h = this.hosts.get(name);
    if (!h) throw new Error(`fake ssh: no host ${name}`);
    return h;
  }

  async connect(host: SshHost): Promise<SshSession> {
    this.connects.push(host);
    const h = this.hosts.get(host.host);
    if (!h) throw new LaunchwrightError('deploy.ssh.connect', `${host.name}: SSH to ${host.host}:${host.port} failed: connect ECONNREFUSED`, { context: { node: host.name, host: host.host } });
    return {
      exec: (command, opts) => h.run(command, opts),
      close: async () => undefined,
    };
  }
}
