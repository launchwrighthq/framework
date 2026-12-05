import { recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { cloudflareRecordSet, type Server, syncRecords } from '../../../src/index.mts';

const member = (name: string, ipv4: string | null, state: Server['state'] = 'running'): Server => ({
  id: name,
  name,
  provider: 'fake',
  type: 'cx22',
  location: 'fsn1',
  state,
  ipv4,
  labels: {},
  createdAt: null,
  billing: 'hourly',
});

describe('syncRecords', () => {
  it('adds the address of each running member and removes a record no member owns, on Cloudflare', async () => {
    const fetch = recordedFetch('fixtures/http/cloudflare/records-sync.json');
    const set = cloudflareRecordSet({ token: 'cf-sekret', zoneId: 'zone-1', name: 'origin.example.com' }, fetch);
    const r = await syncRecords(set, [member('app-burst-1', '192.0.2.1'), member('app-burst-2', '192.0.2.2'), member('app-burst-3', '192.0.2.3', 'starting')]);
    expect(r).toEqual({ added: ['192.0.2.2'], removed: ['198.51.100.9'] });
    expect(fetch.remaining()).toBe(0);
  });
});
