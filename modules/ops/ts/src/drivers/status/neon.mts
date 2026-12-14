import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { type Quota, STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

/** The projects that one probe run reads in detail: one request each. */
const MAX_PROJECTS = 25;

export const neonStatusConfig = z.strictObject({
  /** A personal, organization or project-scoped Neon API key. */
  apiKey: z.string().min(1),
  /** The organization to list. A personal key needs it to see organization projects; an organization key does not. */
  orgId: z.string().min(1).optional(),
  /** The percent of a project quota in use at which the account needs a person. */
  maxUsedPercent: z.number().positive().max(100).default(85),
  url: z.url().default('https://console.neon.tech/api/v2'),
});

const list = z.object({ projects: z.array(z.object({ id: z.string() })) });
const quota = z.object({ compute_time_seconds: z.number().nullish(), active_time_seconds: z.number().nullish() });
const detail = z.object({
  project: z.object({
    name: z.string(),
    compute_time_seconds: z.number(),
    active_time_seconds: z.number(),
    settings: z.object({ quota: quota.nullish() }).nullish(),
  }),
});
type Project = z.infer<typeof detail>['project'];

/** The project quotas the probe compares, with the usage field of the same name. */
const METRICS = [
  { field: 'compute_time_seconds', unit: 'compute hours' },
  { field: 'active_time_seconds', unit: 'active hours' },
] as const;

interface Use {
  project: string;
  quota: Quota;
  share: number;
}

const hours = (seconds: number): number => Math.round((seconds / 3600) * 100) / 100;

/** Each quota of a project that sets one, with the use of the current consumption period. */
function usesOf(p: Project): Use[] {
  const out: Use[] = [];
  for (const m of METRICS) {
    const limit = p.settings?.quota?.[m.field];
    if (!limit) continue;
    out.push({ project: p.name, quota: { used: hours(p[m.field]), limit: hours(limit), unit: m.unit }, share: p[m.field] / limit });
  }
  return out;
}

/**
 * Neon: `GET /projects` proves the key, then `GET /projects/{id}` reads the use of the current
 * consumption period against `settings.quota` of each project. Neon suspends the computes of a
 * project at its quota, so the project nearest to its quota gives the reading. Neon says these
 * counters lag and are not billing records: the probe reads them as an early warning only.
 */
export class NeonStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof neonStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('neon', STATUS_SPEC_VERSION, ['auth', 'quota']);
    this.cfg = neonStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  private async get(path: string): Promise<unknown> {
    const headers = { authorization: `Bearer ${this.cfg.apiKey}` };
    return (await requestJson(this.fetchFn, 'status', 'neon', { url: `${this.cfg.url}${path}`, headers })).body;
  }

  async probe(): Promise<StatusReading> {
    const org = this.cfg.orgId === undefined ? '' : `&org_id=${encodeURIComponent(this.cfg.orgId)}`;
    const ids = readBody(list, await this.get(`/projects?limit=${MAX_PROJECTS}${org}`), 'status', 'neon', 'projects').projects.map((p) => p.id);
    const uses: Use[] = [];
    for (const id of ids) {
      const p = readBody(detail, await this.get(`/projects/${encodeURIComponent(id)}`), 'status', 'neon', 'project').project;
      uses.push(...usesOf(p));
    }
    const count = `${ids.length} projects${ids.length === MAX_PROJECTS ? ` (the first ${MAX_PROJECTS})` : ''}`;
    const worst = uses.sort((a, b) => b.share - a.share)[0];
    if (!worst) return { ok: true, detail: `key accepted, ${count}, no project sets a compute or active time quota` };
    const percent = worst.share * 100;
    const ok = percent < this.cfg.maxUsedPercent;
    const head = `${count}, project ${worst.project} used ${worst.quota.used} of ${worst.quota.limit} ${worst.quota.unit} (${percent.toFixed(1)}%)`;
    return { ok, quota: worst.quota, detail: ok ? head : `${head}, at or over the ${this.cfg.maxUsedPercent}% ceiling` };
  }
}
