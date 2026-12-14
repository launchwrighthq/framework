import { describe, expect, it } from 'vitest';
import { discoverAccounts } from '../../../../src/status/services/discover.mts';

const reader = (sections: Record<string, unknown>) => (name: string) => sections[name];

describe('discoverAccounts', () => {
  it('finds a runpod gpu driver and a DeepSeek openai-compatible llm profile', () => {
    const found = discoverAccounts(
      reader({
        gpu: { fleet: { drivers: { runpod: { apiKey: 'rp-value' } } } },
        llm: { profiles: { deepseek: { driver: 'openai-compatible', baseUrl: 'https://api.deepseek.com', keyRef: 'LLM_DEEPSEEK_API_KEY' } } },
      }),
    );
    expect(found).toEqual([
      { name: 'runpod/gpu', driver: 'runpod', label: 'gpu', source: 'gpu.fleet.drivers.runpod', keys: ['RUNPOD_API_KEY'], config: { apiKey: 'rp-value' }, refs: {}, missing: [] },
      {
        name: 'deepseek/llm',
        driver: 'deepseek',
        label: 'llm',
        source: 'llm.profiles.deepseek',
        keys: ['LLM_DEEPSEEK_API_KEY'],
        config: {},
        refs: { apiKey: 'LLM_DEEPSEEK_API_KEY' },
        missing: [],
      },
    ]);
  });

  it('labels an entry whose name is not its driver and gives one account per key set', () => {
    const found = discoverAccounts(reader({ gpu: { fleet: { drivers: { main: { driver: 'runpod', apiKey: 'a' }, runpod: { apiKey: 'a' }, vast: { apiKey: 'v' } } } } }));
    expect(found.map((a) => a.name)).toEqual(['runpod/gpu-main', 'vast/gpu']);
  });

  it('maps mail, edge, proxy, storage and deploy drivers to their probes', () => {
    const found = discoverAccounts(
      reader({
        mail: { drivers: { mailgun: { apiKey: 'm', domain: 'mg.test', region: 'eu' }, fake: {} } },
        edge: { providers: { cloudflare: { apiToken: 'c', accountId: 'acc' } } },
        proxy: { profiles: { res: { driver: 'dataimpulse', login: 'l', password: 'p' } } },
        storage: { drivers: { media: { driver: 's3', endpoint: 'https://fsn1.your-objectstorage.com', accessKeyId: 'k', secretAccessKey: 's' } } },
        deploy: { server: { drivers: { hetzner: { token: 'h' } } } },
      }),
    );
    expect(found.map((a) => [a.name, a.keys.join(',')])).toEqual([
      ['cloudflare/edge', 'CLOUDFLARE_API_TOKEN'],
      ['mailgun/mail', 'MAILGUN_API_KEY'],
      ['dataimpulse/proxy-res', 'PROXY_RES_LOGIN,PROXY_RES_PASSWORD'],
      ['hetzner-s3/storage-media', 'S3_ACCESS_KEY_ID,S3_SECRET_ACCESS_KEY'],
      ['hetzner/deploy', 'HETZNER_API_TOKEN'],
    ]);
    expect(found[0]?.config).toEqual({ token: 'c', accountId: 'acc' });
    expect(found[1]?.config).toEqual({ apiKey: 'm', region: 'eu' });
  });

  it('marks a required key that the source config holds no value for', () => {
    const [account] = discoverAccounts(reader({ gpu: { fleet: { drivers: { vast: {} } } } }));
    expect(account?.missing).toEqual(['VAST_API_KEY']);
  });
});
