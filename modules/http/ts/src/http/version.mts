import { APP, type Stamp } from '@launchwrighthq/kernel';
import type { HandlerArgs } from '../services/context.mts';

/** `GET /version`: the stamp of the running code, public and never cached. */
export function versionInfo({ ctx }: HandlerArgs): Response {
  const { version, release, commit, builtAt } = ctx.get(APP).config.section<Stamp>('stamp');
  return Response.json({ version, release, commit, builtAt }, { headers: { 'cache-control': 'no-store' } });
}
