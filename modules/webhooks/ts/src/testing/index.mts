// Test helpers of @launchwrighthq/webhooks, exported as "@launchwrighthq/webhooks/testing".
import type { Db } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import type { SafeFetch, SafeFetchInit } from '@launchwrighthq/http';
import { deliveries, endpoints } from '../schema.mts';

/** The tables of the module, in creation order. */
export const webhooksTables = [endpoints, deliveries];

/** Creates the webhook tables in `db`. The queue and rbac tables are separate. */
export async function createWebhookTables(db: Db): Promise<void> {
  await createTables(db, webhooksTables);
}

/** One request that `recordingFetch` got. `body` is the exact text that was sent. */
export interface RecordedRequest {
  url: string;
  init: SafeFetchInit;
  headers: Headers;
  body: string;
}

/**
 * A `SafeFetch` test double. Each call is recorded, then `answer` gives the response. An answer
 * that throws stands for a network error.
 */
export function recordingFetch(answer: (req: RecordedRequest, n: number) => Response | Promise<Response>): SafeFetch & { calls: RecordedRequest[] } {
  const calls: RecordedRequest[] = [];
  const fn: SafeFetch = async (url, init = {}) => {
    const req: RecordedRequest = { url: String(url), init, headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : '' };
    calls.push(req);
    return answer(req, calls.length);
  };
  return Object.assign(fn, { calls });
}
