// The end-user routes of `abtests`. The subject is the signed-in user, else
// the visitor of the `auth` visitor cookie.
import { attachSession, requestTenant, VISITORS } from '@launchwrighthq/auth';
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import type { Subject } from '../services/abtests.mts';
import { ABTESTS } from '../tokens.mts';

const NAME = z.string().min(1).max(100);

/** The body of `POST /v1/abtests/events`. An exposure may name a group with its proof; an action names its action. */
export const eventInput = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('exposed'),
    exposureId: z.uuid(),
    test: NAME,
    surface: z.string().min(1).max(32),
    group: z.string().min(1).max(32).optional(),
    proof: z.string().min(1).max(64).optional(),
    subjectRef: z.string().min(1).max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal('action'),
    exposureId: z.uuid(),
    test: NAME,
    surface: z.string().min(1).max(32),
    action: z.string().min(1).max(32),
  }),
]);
export type EventInput = z.infer<typeof eventInput>;

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue?.path.map(String).join('.') ?? '';
  throw new HttpError(400, 'abtests.input.invalid', field === '' ? 'The input is not valid' : `Field "${field}" ${issue?.message ?? 'is not valid'}`, { cause: r.error });
}

/** The subject of a request: the session user, else the visitor row of the cookie. `mint` writes a visitor when there is none. */
async function subjectOf(ctx: RequestContext, mint: boolean): Promise<{ subject?: Subject; setCookie?: string }> {
  const session = await attachSession(ctx);
  if (session !== undefined) return { subject: { tenantId: session.tenantId, userId: session.userId } };
  const tenantId = requestTenant(ctx);
  if (tenantId === undefined) return {};
  const visitors = ctx.get(VISITORS);
  if (!mint) {
    const value = visitors.cookieOf(ctx.req);
    const row = value === undefined ? undefined : await visitors.find(tenantId, value);
    return row === undefined ? {} : { subject: { tenantId, visitorId: row.id } };
  }
  const cookie = visitors.ensure(ctx.req);
  const row = await visitors.touch(tenantId, cookie.value);
  return { subject: { tenantId, visitorId: row.id }, ...(cookie.setCookie === undefined ? {} : { setCookie: cookie.setCookie }) };
}

/**
 * `GET /v1/abtests/launch`: `{ groups, proofs }` of the subject. A request with no session and no
 * visitor cookie gets a new visitor cookie. Without a tenant, every test answers its control and
 * no proof.
 */
export async function launch({ ctx }: HandlerArgs): Promise<Response> {
  const { subject, setCookie } = await subjectOf(ctx, true);
  const abtests = ctx.get(ABTESTS);
  const body = subject === undefined ? { groups: {}, proofs: {} } : await abtests.launch(subject);
  const res = Response.json(body, { headers: { 'cache-control': 'no-store' } });
  if (setCookie !== undefined) res.headers.append('set-cookie', setCookie);
  return res;
}

/**
 * `POST /v1/abtests/events`: one exposure or one action. The answer is `{ ok: true }`, also when a
 * request has no subject or an action has no exposure: nothing is saved then. A wrong proof is
 * refused with 403 `abtests.proof.invalid`.
 */
export async function postEvent({ ctx, input }: HandlerArgs): Promise<Response> {
  const body = parse(eventInput, input);
  const { subject } = await subjectOf(ctx, false);
  if (subject !== undefined) {
    const abtests = ctx.get(ABTESTS);
    if (body.kind === 'exposed') {
      await abtests.recordExposure(subject, {
        exposureId: body.exposureId,
        test: body.test,
        surface: body.surface,
        ...(body.group === undefined ? {} : { group: body.group }),
        ...(body.proof === undefined ? {} : { proof: body.proof }),
        ...(body.subjectRef === undefined ? {} : { subjectRef: body.subjectRef }),
      });
    } else {
      await abtests.recordAction(subject, { exposureId: body.exposureId, test: body.test, action: body.action, surface: body.surface });
    }
  }
  return Response.json({ ok: true });
}
