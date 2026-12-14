// Discovery: one probe account per supplier driver that the project config already sets. It reads
// the config sections of the other modules only, so a supplier key keeps one name and one value.

/** Reads one raw config section. Undefined when the project has no such section. */
export type SectionReader = (name: string) => unknown;

/** One probe account that the config of another module gives. */
export interface DiscoveredAccount {
  /** The probe name `<driver>/<label>`. */
  name: string;
  /** The status probe driver, for example `runpod`. */
  driver: string;
  /** The module of the source, and its entry when the entry name is not the driver name: `gpu`, `gpu-main`. */
  label: string;
  /** The config path of the source, for example `gpu.fleet.drivers.runpod`. */
  source: string;
  /** The env keys that the probe reads, in the order of its fields. */
  keys: string[];
  /** The probe config: the values that the source config holds. */
  config: Record<string, unknown>;
  /** Probe fields whose value the secrets store gives at each probe, by secret key (`keyRef` of an llm profile). */
  refs: Record<string, string>;
  /** The env keys of required fields that the source config holds no value for. */
  missing: string[];
}

type Cfg = Record<string, unknown>;

/** One probe field: the field of the source, or a secret reference, and the env key it reads. */
interface Field {
  probe: string;
  from?: string;
  ref?: string;
  key: string;
  optional?: boolean;
}

interface Found {
  module: string;
  entry: string;
  source: string;
  driver: string;
  fields: Field[];
  extra?: Cfg;
  cfg: Cfg;
}

function record(v: unknown): Cfg {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Cfg) : {};
}

/** The entries of `drivers` with the factory name of each: its `driver` key, else its name. */
function entries(drivers: unknown): Array<[string, string, Cfg]> {
  return Object.entries(record(drivers)).map(([name, raw]) => {
    const cfg = record(raw);
    return [name, typeof cfg.driver === 'string' ? cfg.driver : name, cfg];
  });
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** `gpu.fleet.drivers`: `runpod`, `runpod-serverless` and `vast`. The Python side also reads `api_key`. */
function gpuSources(read: SectionReader): Found[] {
  const probe: Record<string, [string, string]> = { runpod: ['runpod', 'RUNPOD_API_KEY'], 'runpod-serverless': ['runpod', 'RUNPOD_API_KEY'], vast: ['vast', 'VAST_API_KEY'] };
  return entries(record(record(read('gpu')).fleet).drivers).flatMap(([entry, kind, cfg]) => {
    const hit = probe[kind];
    if (hit === undefined) return [];
    const from = cfg.apiKey === undefined && cfg.api_key !== undefined ? 'api_key' : 'apiKey';
    return [{ module: 'gpu', entry, source: `gpu.fleet.drivers.${entry}`, driver: hit[0], fields: [{ probe: 'apiKey', from, key: hit[1] }], cfg }];
  });
}

/** The status probe of an `openai-compatible` profile, by the host of its base URL or by its name. */
function compatibleProbe(name: string, baseUrl: string | undefined): string | undefined {
  const host = baseUrl !== undefined && URL.canParse(baseUrl) ? new URL(baseUrl).hostname : undefined;
  if (host === undefined) return name === 'deepseek' || name === 'openrouter' ? name : undefined;
  if (host === 'api.deepseek.com' || host.endsWith('.deepseek.com')) return 'deepseek';
  if (host === 'openrouter.ai' || host.endsWith('.openrouter.ai')) return 'openrouter';
  return undefined;
}

/** `llm.profiles`: `anthropic`, `gemini`, `openai`, and `openai-compatible` on DeepSeek or OpenRouter. The key is the `keyRef`. */
function llmSources(read: SectionReader): Found[] {
  return Object.entries(record(record(read('llm')).profiles)).flatMap(([entry, raw]) => {
    const cfg = record(raw);
    const kind = text(cfg.driver);
    const driver = kind === 'openai-compatible' ? compatibleProbe(entry, text(cfg.baseUrl)) : kind === 'anthropic' || kind === 'gemini' || kind === 'openai' ? kind : undefined;
    const ref = text(cfg.keyRef);
    if (driver === undefined || ref === undefined) return [];
    return [{ module: 'llm', entry, source: `llm.profiles.${entry}`, driver, fields: [{ probe: 'apiKey', ref, key: ref }], cfg }];
  });
}

/** `edge.providers.cloudflare`: the API token and the account. */
function edgeSources(read: SectionReader): Found[] {
  const cfg = record(record(record(read('edge')).providers).cloudflare);
  if (Object.keys(cfg).length === 0) return [];
  const extra = text(cfg.accountId) === undefined ? {} : { accountId: cfg.accountId };
  const fields = [{ probe: 'token', from: 'apiToken', key: 'CLOUDFLARE_API_TOKEN' }];
  return [{ module: 'edge', entry: 'cloudflare', source: 'edge.providers.cloudflare', driver: 'cloudflare', fields, extra, cfg }];
}

/** `mail.drivers`: `mailgun` and `resend`. */
function mailSources(read: SectionReader): Found[] {
  return entries(record(read('mail')).drivers).flatMap(([entry, kind, cfg]): Found[] => {
    const source = `mail.drivers.${entry}`;
    if (kind === 'mailgun') {
      const extra = text(cfg.region) === undefined ? {} : { region: cfg.region };
      return [{ module: 'mail', entry, source, driver: 'mailgun', fields: [{ probe: 'apiKey', from: 'apiKey', key: 'MAILGUN_API_KEY' }], extra, cfg }];
    }
    if (kind === 'resend') return [{ module: 'mail', entry, source, driver: 'resend', fields: [{ probe: 'apiKey', from: 'apiKey', key: 'RESEND_API_KEY' }], cfg }];
    return [];
  });
}

/** `proxy.profiles`: `webshare` (API key) and `dataimpulse` (login and password). The keys follow the `PROXY_<NAME>_` grammar. */
function proxySources(read: SectionReader): Found[] {
  return Object.entries(record(record(read('proxy')).profiles)).flatMap(([entry, raw]): Found[] => {
    const cfg = record(raw);
    const head = `PROXY_${entry.toUpperCase()}_`;
    const source = `proxy.profiles.${entry}`;
    if (cfg.driver === 'webshare') return [{ module: 'proxy', entry, source, driver: 'webshare', fields: [{ probe: 'apiKey', from: 'apiKey', key: `${head}API_KEY` }], cfg }];
    if (cfg.driver === 'dataimpulse') {
      const fields = [
        { probe: 'login', from: 'login', key: `${head}LOGIN` },
        { probe: 'password', from: 'password', key: `${head}PASSWORD` },
      ];
      return [{ module: 'proxy', entry, source, driver: 'dataimpulse', fields, cfg }];
    }
    return [];
  });
}

/** `storage.drivers` of driver `s3` on a Backblaze B2 or a Hetzner Object Storage endpoint. */
function storageSources(read: SectionReader): Found[] {
  return entries(record(read('storage')).drivers).flatMap(([entry, kind, cfg]): Found[] => {
    const endpoint = text(cfg.endpoint);
    if (kind !== 's3' || endpoint === undefined || !URL.canParse(endpoint)) return [];
    const host = new URL(endpoint).hostname;
    const source = `storage.drivers.${entry}`;
    if (host.endsWith('.backblazeb2.com')) {
      const fields = [
        { probe: 'keyId', from: 'accessKeyId', key: 'S3_ACCESS_KEY_ID' },
        { probe: 'applicationKey', from: 'secretAccessKey', key: 'S3_SECRET_ACCESS_KEY' },
      ];
      return [{ module: 'storage', entry, source, driver: 'backblaze', fields, cfg }];
    }
    if (!host.endsWith('.your-objectstorage.com')) return [];
    const fields = [
      { probe: 'accessKeyId', from: 'accessKeyId', key: 'S3_ACCESS_KEY_ID' },
      { probe: 'secretAccessKey', from: 'secretAccessKey', key: 'S3_SECRET_ACCESS_KEY' },
    ];
    const extra = { endpoint, ...(text(cfg.region) === undefined ? {} : { region: cfg.region }) };
    return [{ module: 'storage', entry, source, driver: 'hetzner-s3', fields, extra, cfg }];
  });
}

/** The deploy drivers that a probe reads, each with its probe fields: the rows of the discovery table for `deploy`. */
const DEPLOY_PROBES: Array<{ driver: string; fields: Field[] }> = [
  { driver: 'hetzner', fields: [{ probe: 'token', from: 'token', key: 'HETZNER_API_TOKEN' }] },
  { driver: 'digitalocean', fields: [{ probe: 'token', from: 'token', key: 'DIGITALOCEAN_TOKEN' }] },
  {
    driver: 'contabo',
    fields: [
      { probe: 'clientId', from: 'clientId', key: 'CONTABO_CLIENT_ID' },
      { probe: 'clientSecret', from: 'clientSecret', key: 'CONTABO_CLIENT_SECRET' },
      { probe: 'username', from: 'username', key: 'CONTABO_API_USER' },
      { probe: 'password', from: 'password', key: 'CONTABO_API_PASSWORD' },
    ],
  },
  {
    driver: 'aws',
    fields: [
      { probe: 'accessKeyId', from: 'accessKeyId', key: 'AWS_ACCESS_KEY_ID', optional: true },
      { probe: 'secretAccessKey', from: 'secretAccessKey', key: 'AWS_SECRET_ACCESS_KEY', optional: true },
      { probe: 'region', from: 'region', key: 'AWS_REGION', optional: true },
    ],
  },
];

/** `deploy.server.drivers` and `deploy.target.drivers` on `hetzner`, `digitalocean`, `contabo` or `aws`. */
function deploySources(read: SectionReader): Found[] {
  const section = record(read('deploy'));
  return (['server', 'target'] as const).flatMap((part) =>
    entries(record(section[part]).drivers).flatMap(([entry, kind, cfg]): Found[] => {
      const fields = DEPLOY_PROBES.find((p) => p.driver === kind)?.fields;
      return fields === undefined ? [] : [{ module: 'deploy', entry, source: `deploy.${part}.drivers.${entry}`, driver: kind, fields, cfg }];
    }),
  );
}

const SOURCES = [gpuSources, llmSources, edgeSources, mailSources, proxySources, storageSources, deploySources];

/** The label of an account: the module, then the entry name when it is not the driver name. */
function labelOf(module: string, entry: string, driver: string): string {
  const own = entry === driver || entry === module ? module : `${module}-${entry}`;
  return own.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
}

function accountOf(f: Found): DiscoveredAccount {
  const label = labelOf(f.module, f.entry, f.driver);
  const config: Cfg = { ...f.extra };
  const refs: Record<string, string> = {};
  const missing: string[] = [];
  for (const field of f.fields) {
    if (field.ref !== undefined) refs[field.probe] = field.ref;
    else if (field.from !== undefined && text(f.cfg[field.from]) !== undefined) config[field.probe] = f.cfg[field.from];
    else if (field.optional !== true) missing.push(field.key);
  }
  return { name: `${f.driver}/${label}`, driver: f.driver, label, source: f.source, keys: f.fields.map((x) => x.key), config, refs, missing };
}

/**
 * One account per supplier driver of the config of `gpu`, `llm`, `edge`, `mail`, `proxy`,
 * `storage` and `deploy`. Two sources of one probe driver that read the same env keys give one
 * account, the first. It reads no env and no secret.
 */
export function discoverAccounts(read: SectionReader): DiscoveredAccount[] {
  const out: DiscoveredAccount[] = [];
  const seen = new Set<string>();
  for (const found of SOURCES.flatMap((source) => source(read))) {
    const account = accountOf(found);
    const same = `${account.driver} ${account.keys.join(',')}`;
    if (seen.has(same) || out.some((a) => a.name === account.name)) continue;
    seen.add(same);
    out.push(account);
  }
  return out;
}
