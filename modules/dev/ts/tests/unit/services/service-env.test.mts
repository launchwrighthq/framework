import { describe, expect, it } from 'vitest';
import { parseDevConfig, pickServices } from '../../../src/index.mts';
import { imageServiceEnv } from '../../../src/services/service-env.mts';

const HTTP = 8123;

function clickhouse(env: Record<string, string>) {
  const dev = parseDevConfig({ dev: { services: { clickhouse: { image: 'clickhouse/clickhouse-server:25.8', ports: { http: HTTP }, env } } } });
  return pickServices({}, dev);
}

describe('imageServiceEnv', () => {
  it('gives each env key with the host port of its named port', () => {
    const services = clickhouse({ CLICKHOUSE_URL: 'http://127.0.0.1:{port.http}' });
    services[0]!.keys!.ports[0]!.host = HTTP + 1;
    expect(imageServiceEnv(services, {})).toEqual({ CLICKHOUSE_URL: `http://127.0.0.1:${HTTP + 1}` });
  });

  it('keeps an env file value that points at another machine', () => {
    const services = clickhouse({ CLICKHOUSE_URL: 'http://127.0.0.1:{port.http}' });
    expect(imageServiceEnv(services, { CLICKHOUSE_URL: 'https://ch.example.test' })).toEqual({});
    expect(imageServiceEnv(services, { CLICKHOUSE_URL: 'http://localhost:1' })).toEqual({ CLICKHOUSE_URL: `http://127.0.0.1:${HTTP}` });
  });

  it('refuses a port reference that names no port of the service', () => {
    expect(() => imageServiceEnv(clickhouse({ CLICKHOUSE_URL: 'http://127.0.0.1:{port.native}' }), {})).toThrow(expect.objectContaining({ code: 'dev.services.port' }));
  });
});
