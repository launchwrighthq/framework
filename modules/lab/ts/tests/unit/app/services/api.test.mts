import { describe, expect, it } from 'vitest';
import { createLabApi, type FetchLike, LabApiError } from '../../../../src/app/services/api.mts';

interface Sent {
  url: string;
  init: RequestInit | undefined;
}

function recordedFetch(status: number, body: unknown): { fetch: FetchLike; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetch: FetchLike = async (url, init) => {
    sent.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { fetch, sent };
}

describe('createLabApi', () => {
  it('reads the answers of one person from the answers route', async () => {
    const answers = { kind: 'choice', blind: false, complete: false, mine: [], results: null, reopened: [] };
    const { fetch, sent } = recordedFetch(200, answers);
    const api = createLabApi({ fetch, token: 't0' });
    expect(await api.answers('pricing', 'ops')).toEqual(answers);
    expect(sent[0]?.url).toBe('/lab/api/experiments/pricing/answers?person=ops');
  });

  it('sends a write with the session token header and a JSON body', async () => {
    const { fetch, sent } = recordedFetch(200, { experiment: { slug: 'pricing' } });
    const api = createLabApi({ fetch, token: 'session-1' });
    await api.pick('pricing', ['a'], 'layout of a');
    const init = sent[0]?.init;
    expect(sent[0]?.url).toBe('/lab/api/experiments/pricing/pick');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['x-lab-token']).toBe('session-1');
    expect(JSON.parse(String(init?.body))).toEqual({ variants: ['a'], note: 'layout of a' });
  });

  it('throws LabApiError with the status and the server message', async () => {
    const { fetch } = recordedFetch(403, { error: { message: 'A write needs the session token in x-lab-token.' } });
    const api = createLabApi({ fetch, token: '' });
    const failure = await api.drop('pricing', 'no buyer').catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(LabApiError);
    expect((failure as LabApiError).status).toBe(403);
    expect((failure as LabApiError).message).toContain('A write needs the session token in x-lab-token.');
  });

  it('keeps a plain text error body as the message', async () => {
    const { fetch } = recordedFetch(500, 'disk full');
    const failure = await createLabApi({ fetch, token: '' })
      .experiments()
      .catch((err: unknown) => err);
    expect((failure as LabApiError).message).toBe('GET /lab/api/experiments failed with HTTP 500: disk full');
  });
});
