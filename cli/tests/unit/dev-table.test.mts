import { describe, expect, it } from 'vitest';
import { checkDevTable } from '../../src/dev-table.mts';

const messages = (dev: unknown): string[] => checkDevTable(dev).map((f) => f.message);

/** The `[dev]` table, as a module manifest would give it. */
const GOOD = {
  processes: {
    broker: { runtime: 'python', command: 'lw-gpu-broker --config {config} --port {port}', port: true, tunnel: 'fleet', tunnelDriver: 'cloudflared', when: 'fleet != off' },
    control: { runtime: 'python', command: 'lw-fleet --config {config} control', when: 'fleet = rent', optional: true },
    watch: { runtime: 'node', command: 'node watch.mjs', when: 'gpu.budget.daily is set' },
    mailer: { runtime: 'node', command: 'node mailer.mjs', lanes: ['mail'], worker: true, count: 2 },
  },
  services: {
    clickhouse: {
      image: 'clickhouse/clickhouse-server:25.8',
      ports: { http: 8123, native: 9000 },
      env: { CLICKHOUSE_URL: 'http://127.0.0.1:{port.http}' },
      containerEnv: { CLICKHOUSE_PASSWORD: '{env.CLICKHOUSE_PASSWORD}' },
      volumes: { data: '/var/lib/clickhouse' },
      health: { cmd: 'wget -qO- http://127.0.0.1:8123/ping' },
      when: 'CLICKHOUSE_URL is loopback',
    },
    redis: { when: 'always' },
  },
};

describe('checkDevTable', () => {
  it('accepts a manifest without a dev table', () => {
    expect(checkDevTable(undefined)).toEqual([]);
  });

  it('accepts every key of the dev table', () => {
    expect(checkDevTable(GOOD)).toEqual([]);
  });

  it('reports each bad process key with its path', () => {
    const dev = { processes: { echo: { command: 'echo', runtime: 'ruby', port: 'yes', tunnel: 'sometimes', when: 'fleet = cloud', colour: 'red' } } };
    expect(messages(dev)).toEqual([
      '[dev.processes.echo].runtime must be one of "node", "python"',
      '[dev.processes.echo].port must be true or false',
      '[dev.processes.echo].tunnel must be one of "always", "required", "never", "fleet"',
      '[dev.processes.echo].when must be "always", "fleet != off", "fleet = <mode>" or "<config key> is set"',
      '[dev.processes.echo].colour is not a key; use runtime, command, port, tunnel, tunnelDriver, when, optional, lanes, worker, count',
    ]);
  });

  it('reports a worker flag that is no boolean, lanes that are no list of names and a bad count', () => {
    expect(messages({ processes: { mailer: { runtime: 'node', command: 'm', worker: 'yes', lanes: 'mail', count: 17 } } })).toEqual([
      '[dev.processes.mailer].worker must be true or false',
      '[dev.processes.mailer].lanes must be a list of lane names',
      '[dev.processes.mailer].count must be a whole number from 1 to 16',
    ]);
  });

  it('requires runtime and command of a process', () => {
    expect(messages({ processes: { echo: {} } })).toEqual(['[dev.processes.echo] has no runtime', '[dev.processes.echo] has no command']);
  });

  it('requires an image for a service outside the built-in kinds', () => {
    expect(messages({ services: { mailpit: { ports: { smtp: 1025 } }, postgres: {} } })).toEqual(['[dev.services.mailpit] has no image']);
  });

  it('reports bad service ports, env keys, volumes, health and when', () => {
    const dev = {
      services: {
        mailpit: { image: 'axllent/mailpit:v1.27', ports: { smtp: 70000 }, env: { mail_url: 'x' }, volumes: { data: 'relative' }, health: { cmd: 'true', interval: 5 }, when: 'sometimes' },
      },
    };
    expect(messages(dev)).toEqual([
      '[dev.services.mailpit].ports.smtp must be a port from 1 to 65535',
      '[dev.services.mailpit].env has key mail_url, which is not an env key',
      '[dev.services.mailpit].volumes.data must be an absolute container path',
      '[dev.services.mailpit].health must be a table with one key cmd, a non-empty string',
      '[dev.services.mailpit].when must be "always" or "<KEY> is loopback"',
    ]);
  });

  it('reports an unknown sub-table and a bad entry name', () => {
    expect(messages({ surfaces: {}, processes: { Echo: { runtime: 'node', command: 'x' } } })).toEqual([
      '[dev] has key surfaces; use processes and services',
      '[dev.processes.Echo] has a bad name; use lower case letters, digits, - and _',
    ]);
  });
});
