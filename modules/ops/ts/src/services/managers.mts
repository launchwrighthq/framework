import { DB } from '@launchwrighthq/db';
import { type Container, type DriverFactory, LaunchwrightError, LOGGER, Manager, type ManagerConfig } from '@launchwrighthq/kernel';
import { DEFAULT_PROBE_PLAN, type ProbePlan, type StatusAccount, splitProbeConfig } from '../config.mts';
import type { AlertSink } from '../drivers/alerts/contract.mts';
import { FakeAlertSink } from '../drivers/alerts/fake.mts';
import { LogAlertSink } from '../drivers/alerts/log.mts';
import { DeferredAwsCostSource } from './aws-cost-deferred.mts';
import { ContaboCostSource } from '../drivers/cost/contabo.mts';
import type { CostSource } from '../drivers/cost/contract.mts';
import { DigitaloceanCostSource } from '../drivers/cost/digitalocean.mts';
import { FakeCostSource } from '../drivers/cost/fake.mts';
import { GpuCostSource } from '../drivers/cost/gpu.mts';
import { HetznerCostSource } from '../drivers/cost/hetzner.mts';
import { RunpodCostSource } from '../drivers/cost/runpod.mts';
import { StaticCostSource } from '../drivers/cost/static.mts';
import { VastCostSource } from '../drivers/cost/vast.mts';
import { DeferredAwsStatusProbe } from './aws-status-deferred.mts';
import { TwocaptchaStatusProbe } from '../drivers/status/2captcha.mts';
import { AnthropicStatusProbe } from '../drivers/status/anthropic.mts';
import { AnticaptchaStatusProbe } from '../drivers/status/anticaptcha.mts';
import { BackblazeStatusProbe } from '../drivers/status/backblaze.mts';
import { CapsolverStatusProbe } from '../drivers/status/capsolver.mts';
import { GrizzlysmsStatusProbe } from '../drivers/status/grizzlysms.mts';
import { SmspoolStatusProbe } from '../drivers/status/smspool.mts';
import { BunnyStatusProbe } from '../drivers/status/bunny.mts';
import { CloudflareStatusProbe } from '../drivers/status/cloudflare.mts';
import { ContaboStatusProbe } from '../drivers/status/contabo.mts';
import type { StatusProbe } from '../drivers/status/contract.mts';
import { DataimpulseStatusProbe } from '../drivers/status/dataimpulse.mts';
import { DatadogStatusProbe } from '../drivers/status/datadog.mts';
import { DeepseekStatusProbe } from '../drivers/status/deepseek.mts';
import { DigitaloceanStatusProbe } from '../drivers/status/digitalocean.mts';
import { ElevenlabsStatusProbe } from '../drivers/status/elevenlabs.mts';
import { FakeStatusProbe } from '../drivers/status/fake.mts';
import { GeminiStatusProbe } from '../drivers/status/gemini.mts';
import { HetznerStatusProbe } from '../drivers/status/hetzner.mts';
import { HetznerS3StatusProbe } from '../drivers/status/hetzner-s3.mts';
import { IproyalStatusProbe } from '../drivers/status/iproyal.mts';
import { MailgunStatusProbe } from '../drivers/status/mailgun.mts';
import { OpenaiStatusProbe } from '../drivers/status/openai.mts';
import { OpenrouterStatusProbe } from '../drivers/status/openrouter.mts';
import { RedisCloudStatusProbe } from '../drivers/status/redis-cloud.mts';
import { RunpodStatusProbe } from '../drivers/status/runpod.mts';
import { VastStatusProbe } from '../drivers/status/vast.mts';
import { WebshareStatusProbe } from '../drivers/status/webshare.mts';
import { FalStatusProbe } from '../drivers/status/fal.mts';
import { HiggsfieldStatusProbe } from '../drivers/status/higgsfield.mts';
import { NeonStatusProbe } from '../drivers/status/neon.mts';
import { ResendStatusProbe } from '../drivers/status/resend.mts';
import { TextverifiedStatusProbe } from '../drivers/status/textverified.mts';
import { VoidmobStatusProbe } from '../drivers/status/voidmob.mts';

type Cfg = Record<string, unknown>;

/**
 * The status probes, one per supplier, plus one per entry of `ops.status.accounts`. The monitor
 * probes every name under `ops.status.drivers` and every account name `<driver>/<label>`.
 */
export class StatusManager extends Manager<StatusProbe> {
  protected readonly kind = 'ops.status';
  private readonly accountNames: string[] = [];
  /** The floors and the interval of each configured probe, read by the status app. */
  private readonly plans: Record<string, ProbePlan>;

  constructor(config: ManagerConfig & { accounts?: StatusAccount[] }, container: Container) {
    const accounts = config.accounts ?? [];
    const drivers: Record<string, Cfg> = {};
    const plans: Record<string, ProbePlan> = {};
    const add = (name: string, cfg: Cfg): void => {
      const split = splitProbeConfig(cfg);
      drivers[name] = split.driver;
      plans[name] = split.plan;
    };
    for (const [name, cfg] of Object.entries(config.drivers ?? {})) add(name, cfg);
    for (const a of accounts) add(accountName(a), Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'driver' && k !== 'label')));
    super({ default: config.default, drivers }, container);
    this.plans = plans;
    for (const a of accounts) {
      const name = accountName(a);
      if (this.accountNames.includes(name)) {
        throw new LaunchwrightError('ops.status.account', `ops.status.accounts names "${name}" twice. The driver and the label name one account.`, {
          context: { key: 'ops.status.accounts', account: name },
        });
      }
      this.accountNames.push(name);
      // An account uses a built-in probe. Boot builds every account before a project can extend the manager.
      super.extend(name, (cfg, c) => {
        const factory = this.factoryFor(a.driver);
        if (!factory) {
          throw new LaunchwrightError('ops.status.account', `account "${name}" names driver "${a.driver}", which is not known`, {
            context: { key: 'driver', account: name, driver: a.driver },
          });
        }
        return factory(cfg, c);
      });
    }
  }

  protected readonly drivers = {
    runpod: (cfg: Cfg) => new RunpodStatusProbe(cfg),
    vast: (cfg: Cfg) => new VastStatusProbe(cfg),
    hetzner: (cfg: Cfg) => new HetznerStatusProbe(cfg),
    digitalocean: (cfg: Cfg) => new DigitaloceanStatusProbe(cfg),
    contabo: (cfg: Cfg) => new ContaboStatusProbe(cfg),
    anthropic: (cfg: Cfg) => new AnthropicStatusProbe(cfg),
    backblaze: (cfg: Cfg) => new BackblazeStatusProbe(cfg),
    capsolver: (cfg: Cfg) => new CapsolverStatusProbe(cfg),
    '2captcha': (cfg: Cfg) => new TwocaptchaStatusProbe(cfg),
    anticaptcha: (cfg: Cfg) => new AnticaptchaStatusProbe(cfg),
    smspool: (cfg: Cfg) => new SmspoolStatusProbe(cfg),
    grizzlysms: (cfg: Cfg) => new GrizzlysmsStatusProbe(cfg),
    aws: (cfg: Cfg) => new DeferredAwsStatusProbe(cfg),
    cloudflare: (cfg: Cfg) => new CloudflareStatusProbe(cfg),
    bunny: (cfg: Cfg) => new BunnyStatusProbe(cfg),
    mailgun: (cfg: Cfg) => new MailgunStatusProbe(cfg),
    webshare: (cfg: Cfg) => new WebshareStatusProbe(cfg),
    dataimpulse: (cfg: Cfg) => new DataimpulseStatusProbe(cfg),
    iproyal: (cfg: Cfg) => new IproyalStatusProbe(cfg),
    datadog: (cfg: Cfg) => new DatadogStatusProbe(cfg),
    deepseek: (cfg: Cfg) => new DeepseekStatusProbe(cfg),
    elevenlabs: (cfg: Cfg) => new ElevenlabsStatusProbe(cfg),
    gemini: (cfg: Cfg) => new GeminiStatusProbe(cfg),
    'hetzner-s3': (cfg: Cfg) => new HetznerS3StatusProbe(cfg),
    openai: (cfg: Cfg) => new OpenaiStatusProbe(cfg),
    openrouter: (cfg: Cfg) => new OpenrouterStatusProbe(cfg),
    'redis-cloud': (cfg: Cfg) => new RedisCloudStatusProbe(cfg),
    neon: (cfg: Cfg) => new NeonStatusProbe(cfg),
    resend: (cfg: Cfg) => new ResendStatusProbe(cfg),
    fal: (cfg: Cfg) => new FalStatusProbe(cfg),
    higgsfield: (cfg: Cfg) => new HiggsfieldStatusProbe(cfg),
    textverified: (cfg: Cfg) => new TextverifiedStatusProbe(cfg),
    voidmob: (cfg: Cfg) => new VoidmobStatusProbe(cfg),
    fake: (cfg: Cfg) => new FakeStatusProbe(cfg),
  };

  /** The names under `ops.status.drivers` and the account names, sorted. */
  configured(): string[] {
    return Object.keys(this.config.drivers ?? {}).sort();
  }

  /** The floors and the interval of a probe. A probe with no config gets the default plan. */
  plan(name: string): ProbePlan {
    return this.plans[name] ?? DEFAULT_PROBE_PLAN;
  }

  /** The account names `<driver>/<label>` of `ops.status.accounts`. */
  accounts(): string[] {
    return [...this.accountNames];
  }

  private factoryFor(driver: string): DriverFactory<StatusProbe> | undefined {
    return Object.hasOwn(this.drivers, driver) ? (this.drivers as Record<string, DriverFactory<StatusProbe>>)[driver] : undefined;
  }
}

/** The probe name of an account: `<driver>/<label>`. */
export function accountName(a: Pick<StatusAccount, 'driver' | 'label'>): string {
  return `${a.driver}/${a.label}`;
}

/**
 * The cost sources, one per supplier, plus `static` for fixed prices and `gpu` for the hosts of the
 * `gpu` module. The report asks every name under `ops.cost.drivers`.
 */
export class CostManager extends Manager<CostSource> {
  protected readonly kind = 'ops.cost';
  protected readonly drivers = {
    aws: (cfg: Cfg) => new DeferredAwsCostSource(cfg),
    digitalocean: (cfg: Cfg) => new DigitaloceanCostSource(cfg),
    hetzner: (cfg: Cfg) => new HetznerCostSource(cfg),
    contabo: (cfg: Cfg) => new ContaboCostSource(cfg),
    runpod: (cfg: Cfg) => new RunpodCostSource(cfg),
    vast: (cfg: Cfg) => new VastCostSource(cfg),
    static: (cfg: Cfg) => new StaticCostSource(cfg),
    gpu: (cfg: Cfg, c: Container) => {
      if (!c.has(DB)) throw new LaunchwrightError('ops.cost.config', 'the gpu cost source reads gpu_hosts and needs the db module');
      return new GpuCostSource(cfg, c.get(DB));
    },
    fake: (cfg: Cfg) => new FakeCostSource(cfg),
  };

  /** The names under `ops.cost.drivers`, sorted. */
  configured(): string[] {
    return Object.keys(this.config.drivers ?? {}).sort();
  }
}

/** The alert sinks: `log` (the kernel logger, the default) and `fake`. `opsStatusSinkProvider` adds `status` with extend(). */
export class AlertSinkManager extends Manager<AlertSink> {
  protected readonly kind = 'ops.alerts';
  protected readonly drivers = {
    log: (_cfg: Cfg, c: Container) => new LogAlertSink(c.get(LOGGER).child({ module: 'ops' })),
    fake: (cfg: Cfg) => new FakeAlertSink(cfg),
  };
}
