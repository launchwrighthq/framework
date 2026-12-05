import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { datadogConfig, DatadogLogDriver } from '../../../../src/index.mts';
import { recorded } from '../../../support/recorded.mts';

describe('DatadogLogDriver.query', () => {
  const range = { since: new Date('2027-01-15T07:00:00Z'), until: new Date('2027-01-15T08:00:00Z'), limit: 50 };

  it('reads lines from the logs search API with the application key', async () => {
    const fetch = recorded('datadog/query.json');
    const d = new DatadogLogDriver({ apiKey: 'fixture-api-key', appKey: 'fixture-app-key', site: 'datadoghq.eu' }, { fetch });
    expect(await d.query({ text: 'status:error service:api', ...range })).toEqual([
      {
        time: '2027-01-15T07:40:00.000Z',
        level: 'error',
        msg: 'payment webhook failed',
        fields: { service: 'api', route: '/v1/webhooks/stripe', status_code: 500 },
      },
    ]);
    expect(fetch.remaining()).toBe(0);
  });

  it('refuses a query without an application key and names the key', async () => {
    const d = new DatadogLogDriver({ apiKey: 'fixture-api-key' });
    const error = await d.query({ text: '', ...range }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).context.key).toBe('observe.logs.drivers.datadog.appKey');
  });
});

describe('datadog site', () => {
  it('accepts a known Datadog site', () => {
    expect(datadogConfig.safeParse({ apiKey: 'k', site: 'datadoghq.eu' }).success).toBe(true);
  });

  it.each(['evil.example/x?', 'attacker.test', 'datadoghq.com.attacker.test'])('refuses the unknown Datadog site %s', (site) => {
    expect(datadogConfig.safeParse({ apiKey: 'k', site }).success).toBe(false);
  });
});
