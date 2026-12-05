// The hydration mismatch report of a production page: one log line at warn and one count.
import { type HandlerArgs, HttpError } from '@launchwrighthq/http';
import { LOGGER, z } from '@launchwrighthq/kernel';
import { CLIENT_SSR_METRICS } from '../tokens.mts';

/** The body of `POST /_lw/client/hydration`. Each field has a size cap: a browser sends it with no sign-in. */
export const mismatchReport = z.strictObject({
  page: z.string().min(1).max(200),
  path: z.string().min(1).max(2048),
  /** The first node that differs, as a short selector or text. */
  node: z.string().max(500),
  kind: z.enum(['structure', 'text', 'recoverable']),
});
export type MismatchReport = z.infer<typeof mismatchReport>;

/**
 * `POST /_lw/client/hydration`: logs `client.hydration.mismatch` at warn with the page, the path,
 * the node and the kind, and counts `client.hydration.mismatch` with the page. Answers 204. An
 * invalid body gets 400 `client.hydration.invalid`.
 */
export function reportHydration({ ctx, input }: HandlerArgs): Response {
  const parsed = mismatchReport.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.map(String).join('.') ?? '';
    throw new HttpError(400, 'client.hydration.invalid', field === '' ? 'The mismatch report is not valid' : `Field "${field}" ${issue?.message ?? 'is not valid'}`, { cause: parsed.error });
  }
  const report = parsed.data;
  ctx.get(LOGGER).warn('client.hydration.mismatch', { page: report.page, path: report.path, node: report.node, kind: report.kind });
  if (ctx.container.has(CLIENT_SSR_METRICS)) ctx.get(CLIENT_SSR_METRICS).mismatch(report.page);
  return new Response(null, { status: 204 });
}
