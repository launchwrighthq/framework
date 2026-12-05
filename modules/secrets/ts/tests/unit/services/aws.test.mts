import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { AwsSecretsManagerDriver, AwsSsmDriver } from '../../../src/services/aws-stores.mts';
import { awsCredentials, awsKeys, bothKeys, classifyAwsError } from '../../../src/index.mts';
import { IMDS_REGION, STATIC_CREDENTIALS, StubCloud } from '../../support/stub-cloud.mts';

const cloud = new StubCloud();
beforeAll(() => cloud.start());
afterAll(() => cloud.stop());

const base = (): Record<string, unknown> => ({ region: IMDS_REGION, endpoint: cloud.url, maxAttempts: 1, ...STATIC_CREDENTIALS });

describe('AWS drivers', () => {
  it('sign requests with the static credentials from config', async () => {
    cloud.reset({ '/app/KEY_A': 'a' });
    await new AwsSsmDriver({ ...base(), path: '/app/' }).get('KEY_A');
    const [call] = cloud.calls('GetParameter');
    expect(String(call!.headers.authorization)).toContain(`Credential=${STATIC_CREDENTIALS.accessKeyId}/`);
    expect(JSON.parse(call!.body)).toEqual({ Name: '/app/KEY_A', WithDecryption: true });
  });

  it('Secrets Manager set creates a missing secret with the KMS key, and updates an existing one', async () => {
    cloud.reset({ 'app/OLD': 'x' });
    const d = new AwsSecretsManagerDriver({ ...base(), prefix: 'app/', kmsKeyId: 'alias/app' });
    await d.set('NEW', 'n');
    await d.set('OLD', 'y');
    const created = cloud.calls('CreateSecret').map((c) => JSON.parse(c.body) as Record<string, unknown>);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ Name: 'app/NEW', SecretString: 'n', KmsKeyId: 'alias/app' });
    expect(cloud.values.get('app/OLD')).toBe('y');
  });

  it('list follows NextToken across pages', async () => {
    cloud.reset({ '/p/K1': '1', '/p/K2': '2', '/p/K3': '3', '/p/K4': '4', '/p/K5': '5' });
    expect(await new AwsSsmDriver({ ...base(), path: '/p/' }).list('K')).toEqual(['K1', 'K2', 'K3', 'K4', 'K5']);
    expect(cloud.calls('DescribeParameters')).toHaveLength(3);
  });

  it('wraps a service error; the message names the key, never the value', async () => {
    cloud.reset({});
    cloud.awsFailure = 'AccessDeniedException';
    const d = new AwsSecretsManagerDriver({ ...base() });
    const error = await d.set('DB_PASSWORD', 'value-that-must-not-leak').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('secrets.aws-secrets-manager.set');
    expect((error as Error).message).toContain('DB_PASSWORD');
    expect((error as Error).message).toContain('AccessDeniedException');
    expect((error as Error).message).not.toContain('value-that-must-not-leak');
  });

  it('a missing region or half a key pair fails at construction with the key named', () => {
    expect(() => new AwsSsmDriver({})).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'region' }) }));
    expect(() => new AwsSsmDriver({ region: 'eu-west-1', accessKeyId: 'AKID' })).toThrow(
      expect.objectContaining({ context: expect.objectContaining({ key: 'secretAccessKey' }) }),
    );
  });
});

const issuePaths = (value: unknown): string[] => {
  const parsed = awsCredentials.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
};

describe('awsCredentials', () => {
  it('accepts both access keys or neither', () => {
    expect(awsCredentials.parse({ region: 'eu-west-1', accessKeyId: 'AKID', secretAccessKey: 'fake-secret' })).toMatchObject({ accessKeyId: 'AKID' });
    expect(awsCredentials.parse({ region: 'eu-west-1' })).toEqual({ region: 'eu-west-1' });
  });

  it('refuses one access key alone and names the missing key', () => {
    expect(issuePaths({ region: 'eu-west-1', accessKeyId: 'AKID' })).toEqual(['secretAccessKey']);
    expect(issuePaths({ region: 'eu-west-1', secretAccessKey: 'fake-secret' })).toEqual(['accessKeyId']);
  });

  it('keeps the rule on a schema that extends the key fields', () => {
    const extended = awsKeys.extend({ project: awsKeys.shape.accessKeyId }).superRefine(bothKeys);
    expect(extended.safeParse({ accessKeyId: 'AKID' }).success).toBe(false);
  });
});

describe('classifyAwsError', () => {
  const sdkError = (name: string, status?: number): Error =>
    Object.assign(new Error(name), { name, ...(status !== undefined ? { $metadata: { httpStatusCode: status } } : {}) });

  it('sorts an SDK error by name and then by HTTP status', () => {
    expect(classifyAwsError(sdkError('AuthFailure', 400)).kind).toBe('auth');
    expect(classifyAwsError(sdkError('ResourceNotFoundException', 400)).kind).toBe('not-found');
    expect(classifyAwsError(sdkError('ThrottlingException', 400)).kind).toBe('unavailable');
    expect(classifyAwsError(sdkError('ServerFault', 503)).kind).toBe('unavailable');
    expect(classifyAwsError(sdkError('NetworkingError')).kind).toBe('unavailable');
    expect(classifyAwsError(sdkError('InvalidParameterValue', 400))).toEqual({ name: 'InvalidParameterValue', status: 400, kind: 'other' });
  });
});
