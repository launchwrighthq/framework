// The client entry of the web client and of its Mini App. It adds the arrival to the generated
// entry: the referral of the page is on the server before the `initData` sign-in makes the user, and
// the item that the link names opens after the hydration.
import { readPayload } from '@launchwrighthq/client';
import { startClient } from '@launchwrighthq/client/solid';
import { pages } from 'virtual:lw-client-pages';
import { startArrival, targetHref } from './arrival.mts';
import { watchedFetch } from './release.mts';
import * as root from './root.tsx';

/** No top-level await: a page chunk imports the entry chunk, so an entry that waits for a page never finishes. */
async function start(): Promise<void> {
  const payload = readPayload();
  const arrival = startArrival({ fetch: watchedFetch });
  const client = await startClient({ pages, root, mini: payload.mini === true && { fetch: arrival.sessionFetch } });
  const target = await arrival.target;
  if (target !== null) await client.navigate(targetHref(target, payload));
}

void start();
