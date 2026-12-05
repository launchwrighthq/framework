import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { instanceCredentials, InstanceSecretsDriver } from '../../../../src/index.mts';
import { ECS_AUTH_TOKEN, ECS_RELATIVE_URI, IMDS_REGION, IMDS_TOKEN, ROLE_CREDENTIALS, StubCloud } from '../../../support/stub-cloud.mts';

const cloud = new StubCloud();
beforeAll(() => cloud.start());
afterAll(() => cloud.stop());

describe('InstanceSecretsDriver', () => {
  it('IMDSv2: gets a session token by PUT, then the role credentials and the region with that token', async () => {
    cloud.reset({ 'app/KEY_A': 'a' });
    const d = new InstanceSecretsDriver({ store: 'aws-secrets-manager', imdsEndpoint: cloud.url, endpoint: cloud.url, prefix: 'app/' });
    expect(await d.get('KEY_A')).toBe('a');

    const imds = cloud.calls('/latest/');
    expect(imds[0]).toMatchObject({ method: 'PUT', path: '/latest/api/token' });
    for (const call of imds.filter((c) => c.method !== 'PUT')) expect(call.headers['x-aws-ec2-metadata-token']).toBe(IMDS_TOKEN);
    expect(imds.map((c) => c.path)).toContain('/latest/meta-data/placement/region');

    const [aws] = cloud.calls('GetSecretValue');
    expect(String(aws!.headers.authorization)).toContain(`Credential=${ROLE_CREDENTIALS.AccessKeyId}/`);
    expect(String(aws!.headers.authorization)).toContain(`/${IMDS_REGION}/secretsmanager/`);
    expect(aws!.headers['x-amz-security-token']).toBe(ROLE_CREDENTIALS.Token);
  });

  it('ECS: reads the task role credentials with the Authorization token', async () => {
    cloud.reset({ '/app/KEY_A': 'a' });
    cloud.ecsAuthToken = ECS_AUTH_TOKEN;
    try {
      const d = new InstanceSecretsDriver({
        store: 'aws-ssm',
        ecsEndpoint: cloud.url,
        ecsRelativeUri: ECS_RELATIVE_URI,
        ecsAuthToken: ECS_AUTH_TOKEN,
        region: IMDS_REGION,
        endpoint: cloud.url,
        path: '/app/',
      });
      expect(await d.get('KEY_A')).toBe('a');
      expect(cloud.calls('/latest/')).toEqual([]);
      const [aws] = cloud.calls('GetParameter');
      expect(String(aws!.headers.authorization)).toContain(`Credential=${ROLE_CREDENTIALS.AccessKeyId}/`);
    } finally {
      cloud.ecsAuthToken = undefined;
    }
  });

  it('caches the credentials until five minutes before they expire', async () => {
    cloud.reset({});
    const provider = instanceCredentials({ source: 'imds', imdsEndpoint: cloud.url, ecsEndpoint: cloud.url, timeoutMs: 1000 });
    const [a, b] = await Promise.all([provider(), provider()]);
    await provider();
    expect(a).toBe(b);
    expect(a.accessKeyId).toBe(ROLE_CREDENTIALS.AccessKeyId);
    expect(cloud.calls('/latest/api/token')).toHaveLength(1);
  });

  it('fetches again when the credentials expire within refreshMs', async () => {
    cloud.reset({});
    const provider = instanceCredentials({ source: 'imds', imdsEndpoint: cloud.url, ecsEndpoint: cloud.url, timeoutMs: 1000, refreshMs: 7 * 3600_000 });
    await provider();
    await provider();
    expect(cloud.calls('/latest/api/token')).toHaveLength(2);
  });

  it('a failed credential fetch throws without a credential in the message', async () => {
    cloud.reset({});
    cloud.ecsAuthToken = 'another-token';
    try {
      const provider = instanceCredentials({ source: 'ecs', ecsEndpoint: cloud.url, ecsRelativeUri: ECS_RELATIVE_URI, imdsEndpoint: cloud.url, timeoutMs: 1000 });
      const error = await provider().catch((err: unknown) => err);
      expect(error).toBeInstanceOf(LaunchwrightError);
      expect((error as LaunchwrightError).code).toBe('secrets.instance.credentials');
      expect((error as Error).message).toContain('HTTP 401');
      expect((error as Error).message).not.toContain(ROLE_CREDENTIALS.SecretAccessKey);
    } finally {
      cloud.ecsAuthToken = undefined;
    }
  });

  it('refuses a redirect of the ECS endpoint and sends the token to no other host', async () => {
    const trap = await redirectTrap();
    const provider = instanceCredentials({ source: 'ecs', ecsFullUri: `${trap.origin}/creds`, ecsAuthToken: ECS_AUTH_TOKEN, ecsEndpoint: trap.origin, imdsEndpoint: trap.origin, timeoutMs: 1000 });
    const error = await provider().catch((err: unknown) => err);
    expect(error).toMatchObject({ code: 'secrets.instance.credentials' });
    expect((error as Error).message).toContain('HTTP 302');
    expect(trap.reached).toEqual([]);
  });

  it('takes the capabilities of the store it delegates to', () => {
    const d = new InstanceSecretsDriver({ store: 'aws-ssm', region: 'eu-west-1' });
    expect([...d.capabilities].sort()).toEqual(['list', 'write']);
  });

  it('source ecs without a URI or a region fails with the key named', () => {
    expect(() => new InstanceSecretsDriver({ store: 'aws-ssm', source: 'ecs', region: 'eu-west-1' })).toThrow(
      expect.objectContaining({ context: expect.objectContaining({ key: 'ecsRelativeUri' }) }),
    );
    expect(() => new InstanceSecretsDriver({ store: 'aws-ssm', ecsRelativeUri: ECS_RELATIVE_URI })).toThrow(
      expect.objectContaining({ context: expect.objectContaining({ key: 'region' }) }),
    );
  });
});
