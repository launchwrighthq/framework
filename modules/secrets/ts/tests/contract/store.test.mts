import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, beforeAll } from 'vitest';
import { AwsSecretsManagerDriver, AwsSsmDriver } from '../../src/services/aws-stores.mts';
import {
  FakeSecretsDriver,
  FileSecretsDriver,
  GithubSecretsDriver,
  InfisicalSecretsDriver,
  InstanceSecretsDriver,
} from '../../src/index.mts';
import { STORE_SEED, storeContract } from '../../src/testing/index.mts';
import { githubApi } from '../support/github-api.mts';
import { STORE_FILE } from '../support/paths.mts';
import { ECS_RELATIVE_URI, IMDS_REGION, INFISICAL, STATIC_CREDENTIALS, StubCloud } from '../support/stub-cloud.mts';

const cloud = new StubCloud();
beforeAll(() => cloud.start());
afterAll(() => cloud.stop());

runContract(storeContract, () => new FakeSecretsDriver({ values: { ...STORE_SEED } }));

runContract(storeContract, () => new FileSecretsDriver({ path: STORE_FILE }));

runContract(storeContract, () => {
  cloud.reset(STORE_SEED, { prefix: 'myapp/prod/' });
  return new AwsSecretsManagerDriver({ region: IMDS_REGION, endpoint: cloud.url, prefix: 'myapp/prod/', ...STATIC_CREDENTIALS });
});

runContract(storeContract, () => {
  cloud.reset(STORE_SEED, { prefix: '/myapp/prod/' });
  return new AwsSsmDriver({ region: IMDS_REGION, endpoint: cloud.url, path: '/myapp/prod/', ...STATIC_CREDENTIALS });
});

runContract(storeContract, () => {
  cloud.reset(STORE_SEED, { prefix: 'myapp/' });
  return new InstanceSecretsDriver({ store: 'aws-secrets-manager', source: 'imds', imdsEndpoint: cloud.url, endpoint: cloud.url, prefix: 'myapp/' });
});

runContract(storeContract, () => {
  cloud.reset(STORE_SEED, { prefix: '/myapp/' });
  return new InstanceSecretsDriver({
    store: 'aws-ssm',
    ecsEndpoint: cloud.url,
    ecsRelativeUri: ECS_RELATIVE_URI,
    region: IMDS_REGION,
    endpoint: cloud.url,
    path: '/myapp/',
  });
});

runContract(storeContract, () => {
  cloud.reset(STORE_SEED);
  return new InfisicalSecretsDriver({ siteUrl: cloud.url, ...INFISICAL });
});

runContract(storeContract, () => new GithubSecretsDriver({ owner: 'acme', repo: 'shop', token: 'fixture-gh-token' }, { fetch: githubApi({ ...STORE_SEED }).fetch }));
