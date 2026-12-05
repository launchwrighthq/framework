import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { monitoringConfig, NODE_AGENT_COMPOSE, NODE_AGENT_FLUENT_BIT, NODE_AGENT_SCRAPE, renderNodeAgent, renderStack } from '../../../src/index.mts';

type Service = { image: string; command?: string[]; volumes?: string[]; secrets?: string[]; environment?: Record<string, string>; pid?: string };
type Compose = { name: string; services: Record<string, Service>; secrets?: Record<string, { environment: string }> };

const config = (nodeAgent: Record<string, unknown>) =>
  monitoringConfig.parse({
    victoriametrics: { hostname: 'metrics.example.com' },
    victorialogs: { hostname: 'logs.example.com' },
    proxy: { users: [{ name: 'production', passwordHash: { secret: 'MON_WRITE_HASH' }, access: 'write' }] },
    nodeAgent: { enabled: true, user: 'production', password: { secret: 'MONITORING_WRITE_PASSWORD' }, labels: { environment: 'production' }, ...nodeAgent },
  });

describe('renderNodeAgent', () => {
  it('renders no file while the node agent is off', () => {
    expect(renderNodeAgent(monitoringConfig.parse({})).files).toEqual({});
    expect(renderStack({}).nodeAgent).toEqual({ files: {}, secrets: [] });
  });

  it('runs node-exporter on the host and vmagent that writes to the stack with a node label', () => {
    const r = renderNodeAgent(config({}));
    const doc = parse(r.files[NODE_AGENT_COMPOSE] as string) as Compose;
    expect(doc.name).toBe('monitoring-node');
    expect(doc.services['node-exporter']).toMatchObject({ image: 'prom/node-exporter:v1.9.1', pid: 'host', command: ['--path.rootfs=/host'], volumes: ['/:/host:ro,rslave'] });
    expect(doc.services.vmagent?.command).toEqual([
      '-promscrape.config=/etc/vmagent/scrape.yml',
      '-remoteWrite.url=https://metrics.example.com/api/v1/write',
      '-remoteWrite.tmpDataPath=/vmagent-data',
      '-remoteWrite.label=node=${NODE_NAME:?NODE_NAME is not set: write the node name to the .env next to node-agent/compose.yml}',
      '-remoteWrite.label=environment=production',
      '-remoteWrite.basicAuth.username=production',
      '-remoteWrite.basicAuth.passwordFile=/run/secrets/mon_monitoring_write_password',
    ]);
    expect(doc.secrets).toEqual({ mon_monitoring_write_password: { environment: 'MON_MONITORING_WRITE_PASSWORD' } });
    expect(r.secrets.map((s) => [s.env, s.secret])).toEqual([['MON_MONITORING_WRITE_PASSWORD', 'MONITORING_WRITE_PASSWORD']]);
  });

  it('scrapes node-exporter and the extra jobs of the node', () => {
    const r = renderNodeAgent(config({ scrape: [{ job: 'api', targets: ['127.0.0.1:9464'] }] }));
    const scrape = parse(r.files[NODE_AGENT_SCRAPE] as string) as { scrape_configs: Array<{ job_name: string; static_configs: Array<{ targets: string[] }> }> };
    expect(scrape.scrape_configs.map((j) => [j.job_name, j.static_configs[0]?.targets])).toEqual([
      ['node', ['node-exporter:9100']],
      ['api', ['127.0.0.1:9464']],
    ]);
  });

  it('ships the container logs to the JSON lines intake of VictoriaLogs with the password as an env reference', () => {
    const text = renderNodeAgent(config({})).files[NODE_AGENT_FLUENT_BIT] as string;
    expect(text).toContain('    Host             logs.example.com\n    Port             443\n');
    expect(text).toContain('    URI              /insert/jsonline?_stream_fields=node%2Ccontainer&_msg_field=log&_time_field=date\n');
    expect(text).toContain('    HTTP_Passwd      ${MON_MONITORING_WRITE_PASSWORD}\n');
    expect(text).toContain('    Record node ${NODE_NAME}\n    Record environment production\n');
  });

  it('leaves Fluent Bit out when it is off', () => {
    const r = renderNodeAgent(config({ fluentBit: { enabled: false } }));
    expect(Object.keys(r.files).sort()).toEqual([NODE_AGENT_COMPOSE, NODE_AGENT_SCRAPE]);
  });

  it('refuses a node agent without a URL a node can reach', () => {
    const r = monitoringConfig.safeParse({ nodeAgent: { enabled: true } });
    expect(r.error?.issues.map((i) => i.path.join('.'))).toEqual(['nodeAgent.remoteWrite.url', 'nodeAgent.logs.url']);
  });
});
