// The inbound routes of the status app: the posts of the status Worker and the Alertmanager
// webhook. The provider adds the table to `HTTP_MODULE_ROUTES` when `opsStatus.edge` or
// `opsStatus.alertmanager` is set.
import { type HandlerArgs, HttpError, moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { statusInboundFrom } from './services/inbound-from.mts';
import type { StatusInbound } from './services/inbound.mts';
import { ALERTMANAGER_PATH, MAIL_PATH, UPTIME_PATH } from './services/wire.mts';

/** The HTTP status of each refusal and of a send that reached no chat. */
const STATUS_OF: Record<string, number> = {
  'ops.status.inbound.off': 404,
  'ops.status.inbound.auth': 401,
  'ops.status.inbound.body': 400,
  'ops.status.deliver': 503,
  'ops.status.uptime.route': 503,
};

type Call = (inbound: StatusInbound, raw: Uint8Array, headers: Headers) => Promise<unknown>;

/**
 * One route: the raw body and the headers go to the inbound service. A refusal answers its status
 * with the code and the message, which hold no secret. A 503 tells the Worker to post the mail
 * straight to the home chat.
 */
function inboundRoute(call: Call) {
  return async ({ ctx }: HandlerArgs): Promise<Response> => {
    const raw = new Uint8Array(await ctx.req.arrayBuffer());
    try {
      return Response.json(await call(statusInboundFrom(ctx.container), raw, ctx.req.headers));
    } catch (err) {
      const status = err instanceof LaunchwrightError ? STATUS_OF[err.code] : undefined;
      if (status === undefined || !(err instanceof LaunchwrightError)) throw err;
      throw new HttpError(status, err.code, err.message, { cause: err });
    }
  };
}

/** `POST` of the uptime batches, the Worker mail and the Alertmanager webhook. No cookie, so no CSRF check. */
export const statusRoutes: ModuleRouteTable = moduleRoutes('ops', (r) => {
  r.group({ name: 'ops.status', prefix: '', locales: 'none', csrf: false, bodyLimit: '256kb' }, (g) => {
    g.post(UPTIME_PATH, inboundRoute((s, raw, h) => s.uptime(raw, h)), { id: 'ops.status.uptime' });
    g.post(MAIL_PATH, inboundRoute((s, raw, h) => s.mail(raw, h)), { id: 'ops.status.mail' });
    g.post(ALERTMANAGER_PATH, inboundRoute((s, raw, h) => s.alertmanager(raw, h)), { id: 'ops.status.alertmanager' });
  });
});
