import { describe, expect, it } from 'vitest';
import { oauthClientId, policyApi } from '../../../src/index.mts';
import { policyReplay } from '../../support/policy-replay.mts';
import { rejection } from '../../support/stubs.mts';

const SECRET = 'tskey-client-kFIXTURE-notARealSecret0123';

describe('oauthClientId', () => {
  it('takes the third field of an OAuth client secret', () => {
    expect(oauthClientId(SECRET)).toBe('kFIXTURE');
  });

  it('gives an empty id for text with too few fields', () => {
    expect(oauthClientId('tskey-client-short')).toBe('');
  });
});

describe('policyApi', () => {
  it('reads the live policy with its ETag after the token request', async () => {
    const replay = policyReplay('policy-dev-only');
    const live = await (await policyApi(replay, SECRET)).read();
    expect(live.etag).toBe('"0f1e2d3c4b5a69788796a5b4c3d2e1f0"');
    expect(Object.keys(live.policy)).toEqual(['acls', 'ssh']);
    expect(replay.sent.map((s) => `${s.method} ${s.url}`)).toEqual(['POST https://api.tailscale.com/api/v2/oauth/token', 'GET https://api.tailscale.com/api/v2/tailnet/-/acl']);
  });

  it('maps a refused token request to tunnel.tailnet.policy.auth with no secret in the message', async () => {
    const err = await rejection(policyApi(policyReplay('policy-token-refused'), SECRET));
    expect(err.code).toBe('tunnel.tailnet.policy.auth');
    expect(`${err.message} ${JSON.stringify(err.context)}`).not.toContain(SECRET);
  });
});
