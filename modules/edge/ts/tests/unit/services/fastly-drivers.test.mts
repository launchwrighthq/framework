// The Fastly drivers beyond the contract: the SigV4 signer, the Next-Gen WAF conditions and the refusals.
import { describe, expect, it } from 'vitest';
import { ngwafConditions } from '../../../src/drivers/waf/fastly.mts';
import { wafRule } from '../../../src/drivers/waf/contract.mts';
import type { EdgeDriver } from '../../../src/services/driver.mts';
import { EMPTY_SHA256, sigV4Authorization } from '../../../src/services/fastly-api.mts';
import { fastlyDrivers } from '../../../src/services/fastly-drivers.mts';
import { replayFetch, SAMPLES } from '../../../src/testing/index.mts';
import { FASTLY } from '../../support/providers.mts';

describe('fastly drivers', () => {
  it('registers no driver for dns and video, which Fastly does not have', () => {
    expect(fastlyDrivers.dns).toBeUndefined();
    expect(fastlyDrivers.video).toBeUndefined();
    expect(Object.keys(fastlyDrivers)).toHaveLength(11);
  });

  it('signs SigV4 as the AWS get-vanilla test vector', () => {
    const auth = sigV4Authorization(
      { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service' },
      { method: 'GET', path: '/', headers: { host: 'example.amazonaws.com', 'x-amz-date': '20150830T123600Z' }, payloadHash: EMPTY_SHA256 },
    );
    expect(auth).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });

  it('gives Next-Gen WAF conditions: a group with any for a list, single conditions otherwise', () => {
    const rule = wafRule.parse({ description: 'x', action: 'block', paths: ['/a', '/b'], countries: ['RU'] });
    expect(ngwafConditions(rule)).toEqual([
      {
        type: 'group',
        group_operator: 'any',
        conditions: [
          { type: 'single', field: 'path', operator: 'like', value: '/a*' },
          { type: 'single', field: 'path', operator: 'like', value: '/b*' },
        ],
      },
      { type: 'single', field: 'country', operator: 'equals', value: 'RU' },
    ]);
  });

  it('refuses a log rule, which Next-Gen WAF request rules do not have', async () => {
    const replay = replayFetch([]);
    const d = fastlyDrivers.waf?.(FASTLY, { fetch: replay.fetch }) as EdgeDriver<typeof SAMPLES.waf>;
    const settings = { rules: [wafRule.parse({ description: 'watch', action: 'log', ips: ['198.51.100.7'] })] };
    await expect(d.apply(settings, [{ key: 'rule watch', action: 'create', to: {} }])).rejects.toMatchObject({ code: 'edge.waf.action' });
  });

  it('refuses an image change, which Fastly makes on request', async () => {
    const d = fastlyDrivers.images?.(FASTLY, { fetch: replayFetch([]).fetch }) as EdgeDriver<typeof SAMPLES.images>;
    await expect(d.apply(SAMPLES.images, [{ key: 'resizing', action: 'update', from: 'off', to: 'on' }])).rejects.toMatchObject({ code: 'edge.apply.manual' });
  });

  it('throws edge.fastly.request with the status and never the token', async () => {
    const replay = replayFetch([
      { request: { method: 'POST', url: 'https://api.fastly.com/service/SU1Z0isxPaozGVKXdv0eY/purge_all' }, response: { status: 401, body: { msg: 'Provided credentials are missing or invalid' } } },
    ]);
    const d = fastlyDrivers.purge?.(FASTLY, { fetch: replay.fetch }) as unknown as { purge(t: { all: true }): Promise<void> };
    const err = await d.purge({ all: true }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'edge.fastly.request', context: { status: 401 } });
    expect((err as Error).message).toContain('credentials are missing');
    expect(JSON.stringify(err) + (err as Error).message).not.toContain('test-fastly-token');
  });

  it('needs the serviceId for a service capability', () => {
    expect(() => fastlyDrivers.cdn?.({ apiToken: 't' }, { fetch: replayFetch([]).fetch })).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'serviceId' }) }));
  });
});
