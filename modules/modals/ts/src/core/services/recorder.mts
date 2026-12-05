// The client half of the show records: the arbiter hands each `shown` and
// `closed` event to a recorder. The default recorder posts it to `POST /v1/modals/events`.
import { createClientFetch, type FetchFn, responseError } from '@launchwrighthq/client';
import type { ModalEventRequest } from './wire.mts';

/** The default path of the record route. */
export const EVENTS_PATH = '/v1/modals/events';

/**
 * Takes one event. A rejection costs the record, never the modal: the arbiter gives it to
 * `onRecordError`. `keepalive` is true for a close, so the post survives a closing page.
 */
export type ModalRecorder = (event: ModalEventRequest, opts: { keepalive: boolean }) => Promise<void>;

export interface FetchRecorderOptions {
  /** The record route. Default `/v1/modals/events`. */
  url?: string;
  /**
   * The fetch. Default: `createClientFetch()` of `client`, which sends the cookies and the CSRF
   * header. A native app or a Mini App passes `bearerFetch` of `client`.
   */
  fetch?: FetchFn;
}

/** A recorder that posts each event as JSON. An answer that is not 2xx rejects with its `ClientApiError`. */
export function fetchRecorder(opts: FetchRecorderOptions = {}): ModalRecorder {
  const url = opts.url ?? EVENTS_PATH;
  const send = opts.fetch ?? createClientFetch();
  return async (event, { keepalive }) => {
    const res = await send(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event), keepalive });
    if (!res.ok) throw await responseError(res, url);
  };
}
