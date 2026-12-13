import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { serviceAccountToken } from '../../services/google-token.mts';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson, secondary } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const BILLING = 'https://cloudbilling.googleapis.com/v1';
/** Read billing and nothing else. */
const SCOPE = 'https://www.googleapis.com/auth/cloud-billing.readonly';

export const geminiStatusConfig = z
  .strictObject({
    /** The Generative Language API key. */
    apiKey: z.string().min(1),
    /** The Google Cloud project that the key bills to. With the service account, the probe reads billing. */
    projectId: z.string().min(1).optional(),
    /** `client_email` of a service-account key file. */
    clientEmail: z.string().min(1).optional(),
    /** `private_key` of the same file, a PEM. `\n` escapes become line breaks. */
    privateKey: z.string().min(1).optional(),
  })
  .superRefine((v, ctx) => {
    const given = [v.projectId, v.clientEmail, v.privateKey].filter((x) => x !== undefined).length;
    if (given !== 0 && given !== 3) {
      ctx.addIssue({ code: 'custom', path: ['projectId'], message: 'set projectId, clientEmail and privateKey together: the billing API refuses API keys' });
    }
  });

/** A Google API error body. An invalid API key answers 400 with the reason `API_KEY_INVALID`. */
const googleError = z.object({ error: z.object({ details: z.array(z.object({ reason: z.string().optional() })).optional() }) });
const models = z.object({ models: z.array(z.object({ name: z.string() })).nullish() });
const billingInfo = z.object({ billingEnabled: z.boolean().nullish(), billingAccountName: z.string().nullish() });
const billingAccount = z.object({ open: z.boolean().nullish(), displayName: z.string().nullish() });

/**
 * Gemini API: `GET /models` with the key in the `x-goog-api-key` header proves the key. With a service account,
 * it also reads `projects/<id>/billingInfo`: Google turns billing off on a project when a charge
 * fails, and the API stops answering then, so billing off reads not ok. A closed billing account
 * reads not ok too. A service account without `billing.accounts.get` still gives the reading.
 */
export class GeminiStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof geminiStatusConfig>;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('gemini', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = geminiStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
    this.now = opts.now ?? (() => systemClock.date());
  }

  async probe(): Promise<StatusReading> {
    const keyed = await requestJson(this.fetchFn, 'status', 'gemini', { url: `${API}/models?pageSize=1`, headers: { 'x-goog-api-key': this.cfg.apiKey } }, { allow: [400] });
    if (keyed.status === 400) {
      const invalidKey = googleError.safeParse(keyed.body).data?.error.details?.some((d) => d.reason === 'API_KEY_INVALID') === true;
      throw new LaunchwrightError(invalidKey ? 'ops.status.auth' : 'ops.status.http', `gemini: generativelanguage.googleapis.com ${invalidKey ? 'rejected the API key' : 'answered 400'} (HTTP 400)`, {
        context: { supplier: 'gemini', host: 'generativelanguage.googleapis.com', status: 400 },
      });
    }
    readBody(models, keyed.body, 'status', 'gemini', 'models');
    const { projectId, clientEmail, privateKey } = this.cfg;
    if (projectId === undefined || clientEmail === undefined || privateKey === undefined) {
      return { ok: true, detail: 'key accepted; billing not read (set projectId, clientEmail and privateKey)' };
    }
    const token = await serviceAccountToken(this.fetchFn, 'gemini', { clientEmail, privateKey, scope: SCOPE, at: this.now() });
    const headers = { authorization: `Bearer ${token}` };
    const infoRes = await requestJson(this.fetchFn, 'status', 'gemini', { url: `${BILLING}/projects/${encodeURIComponent(projectId)}/billingInfo`, headers });
    const info = readBody(billingInfo, infoRes.body, 'status', 'gemini', 'billingInfo');
    if (info.billingEnabled !== true) return { ok: false, detail: `billing is off on project ${projectId}, so the API stops answering` };
    if (!info.billingAccountName) return { ok: false, detail: `project ${projectId} has no billing account` };
    const name = info.billingAccountName;
    const linked = await secondary('status', async () => {
      const res = await requestJson(this.fetchFn, 'status', 'gemini', { url: `${BILLING}/${name}`, headers });
      return readBody(billingAccount, res.body, 'status', 'gemini', 'billing account');
    });
    if (linked.kind === 'ok' && linked.value.open === false) return { ok: false, detail: `billing account ${linked.value.displayName ?? name} is closed` };
    const part =
      linked.kind === 'ok'
        ? `billing account ${linked.value.displayName ?? name} open`
        : linked.kind === 'forbidden'
          ? 'billing account state not readable (needs billing.accounts.get)'
          : `billing account state not read: ${linked.why}`;
    return { ok: true, detail: `key accepted, billing on for ${projectId}, ${part}` };
  }
}
