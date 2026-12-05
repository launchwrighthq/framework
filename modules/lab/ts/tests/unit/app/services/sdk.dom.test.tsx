import { afterEach, describe, expect, it } from 'vitest';
import type { FetchLike } from '../../../../src/app/services/api.mts';
import { createLabSdk, sdkTarget } from '../../../../src/app/services/sdk.mts';

const sent: Array<{ url: string; init: RequestInit | undefined }> = [];
const recordedFetch: FetchLike = async (url, init) => {
  sent.push({ url, init });
  return new Response(JSON.stringify({ answer: { ...JSON.parse(String(init?.body)), at: '2026-11-25T10:00:00Z', files: {} } }), { status: 200 });
};

function tokenMeta(content: string): void {
  const meta = document.createElement('meta');
  meta.name = 'lab-token';
  meta.content = content;
  document.head.append(meta);
}

afterEach(() => {
  sent.length = 0;
  document.head.querySelectorAll('meta[name="lab-token"]').forEach((m) => m.remove());
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('sdkTarget', () => {
  it('reads the experiment from the path of a custom page and the token from its head', () => {
    window.history.replaceState(null, '', '/lab/files/lab/banner-buttons/index.html');
    tokenMeta('page-token');
    expect(sdkTarget(window)).toEqual({ slug: 'banner-buttons', token: 'page-token' });
  });

  it('takes the experiment and the token from the query first', () => {
    window.history.replaceState(null, '', '/lab/files/lab/banner-buttons/index.html?lab-slug=other&lab-token=q-token');
    expect(sdkTarget(window)).toEqual({ slug: 'other', token: 'q-token' });
  });

  it('refuses a page that names no experiment', () => {
    window.history.replaceState(null, '', '/elsewhere.html');
    expect(() => sdkTarget(window)).toThrow('names no experiment');
  });
});

describe('createLabSdk', () => {
  it('posts an answer with the person that the Lab app keeps and the token', async () => {
    window.history.replaceState(null, '', '/lab/files/lab/banner-buttons/index.html');
    tokenMeta('page-token');
    window.localStorage.setItem('lab.person', 'ops');
    const record = await createLabSdk(window, recordedFetch).answer({ item: 'main', kind: 'choice', value: 'a' });
    expect(record.person).toBe('ops');
    expect(sent[0]?.url).toBe('/lab/api/experiments/banner-buttons/answers');
    expect((sent[0]?.init?.headers as Record<string, string>)['x-lab-token']).toBe('page-token');
  });

  it('refuses an answer when no person name is known', async () => {
    window.history.replaceState(null, '', '/lab/files/lab/banner-buttons/index.html');
    await expect(createLabSdk(window, recordedFetch).answer({ item: 'main', kind: 'rating', value: 4 })).rejects.toThrow('No person name');
    expect(sent).toEqual([]);
  });
});
