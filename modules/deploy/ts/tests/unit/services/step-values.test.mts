import { describe, expect, it } from 'vitest';
import type { EarlierStep } from '../../../src/drivers/step/contract.mts';
import { fillStepRecord, fillStepValues, readOutput } from '../../../src/services/step-values.mts';

const HOST0_IPV4S = ['203.0.113.10', '203.0.113.11'];
const GATEWAYS = [
  { name: 'gw1', ipv4s: ['198.51.100.1', '198.51.100.2'] },
  { name: 'gw2', ipv4s: ['198.51.100.3'] },
];

/** An infra step keys its outputs `infra.<root>.<output>`; the host-script step gives a public key per node. */
const EARLIER: EarlierStep[] = [
  { name: 'infra', kind: 'infra', state: 'changed', outputs: { 'infra.production.host0_ipv4s': HOST0_IPV4S, 'infra.production.mail_gateways': GATEWAYS, 'infra.production.region': 'fsn1' } },
  { name: 'host0-keys', kind: 'host-script', state: 'changed', outputs: { public_key: { 'host-0': 'pk-host0' } } },
];

const fill = (text: string, earlier: EarlierStep[] = EARLIER) => fillStepValues(text, { earlier });

describe('fillStepValues', () => {
  it('fills a scalar output of an earlier step', () => {
    expect(fill('REGION={steps.infra.production.region}')).toEqual({ value: 'REGION=fsn1', waits: [] });
  });

  it('walks a list index and a nested key past the output key', () => {
    expect(fill('{steps.infra.production.host0_ipv4s.0} {steps.host0-keys.public_key.host-0}').value).toBe(`${HOST0_IPV4S[0]} pk-host0`);
  });

  it('gives any output as compact JSON with :json', () => {
    expect(fill('{steps.infra.production.mail_gateways:json}').value).toBe(JSON.stringify(GATEWAYS));
  });

  it('joins a list of scalars by one space with :words', () => {
    expect(fill('{steps.infra.production.host0_ipv4s:words}').value).toBe(HOST0_IPV4S.join(' '));
  });

  it('refuses a list without a format, and :words on a list of objects', () => {
    expect(() => fill('{steps.infra.production.host0_ipv4s}')).toThrow(expect.objectContaining({ code: 'deploy.step.values' }));
    expect(() => fill('{steps.infra.production.mail_gateways:words}')).toThrow(expect.objectContaining({ code: 'deploy.step.values' }));
  });

  it('fails for a missing step, a missing key and a missing index', () => {
    for (const text of ['{steps.compute.routes}', '{steps.infra.production.nope}', '{steps.infra.production.host0_ipv4s.7}']) {
      expect(() => fill(text)).toThrow(expect.objectContaining({ code: 'deploy.step.values' }));
    }
  });

  it('keeps a pending output in place and names what it waits for', () => {
    const planned: EarlierStep[] = [...EARLIER, { name: 'install', kind: 'host-script', state: 'planned', outputs: {}, pending: ['public_key'] }];
    expect(fill('KEY={steps.install.public_key.gw1} {steps.install.public_key:json}', planned)).toEqual({
      value: 'KEY={steps.install.public_key.gw1} {steps.install.public_key:json}',
      waits: ['install.public_key'],
    });
  });

  it('waits for every output of a step that declares the pending name *', () => {
    const planned: EarlierStep[] = [...EARLIER, { name: 'routes', kind: 'compute', state: 'planned', outputs: {}, pending: ['*', 'env'] }];
    expect(fill('{steps.routes.table:json} {steps.routes.env.MAIL_IP_ROUTES}', planned)).toEqual({
      value: '{steps.routes.table:json} {steps.routes.env.MAIL_IP_ROUTES}',
      waits: ['routes.table', 'routes.env'],
    });
  });

  it('leaves the target placeholders and the node placeholders without a node scope', () => {
    expect(fill('{dir}/{release} {node.name}').value).toBe('{dir}/{release} {node.name}');
  });

  it('fills the name, the index and the entry fields of a node', () => {
    const node = { name: 'gw2', index: 2, entry: GATEWAYS[1] as Record<string, unknown> };
    expect(fillStepValues('{node.name} {node.index} {node.ipv4s:words} {node.ipv4s}', { earlier: [], node }).value).toBe(`gw2 2 ${GATEWAYS[1]?.ipv4s.join(' ')} ${JSON.stringify(GATEWAYS[1]?.ipv4s)}`);
  });

  it('refuses an entry field on a fixed node', () => {
    expect(() => fillStepValues('{node.ipv4s}', { earlier: [], node: { name: 'h1', index: 1 } })).toThrow(expect.objectContaining({ code: 'deploy.step.values' }));
  });

  it('refuses a format other than json and words', () => {
    expect(() => fill('{steps.infra.production.region:yaml}')).toThrow(expect.objectContaining({ code: 'deploy.step.values' }));
  });
});

describe('fillStepValues refuseSecrets', () => {
  const KEYS: EarlierStep = { name: 'keys', kind: 'host-script', state: 'changed', outputs: { private_key: { gw1: 'sk-gw1-value' }, 'gw1.private_key': 'sk-gw1-value', region: 'fsn1' }, secretOutputs: ['private_key', 'gw1.private_key'] };
  const PLANNED: EarlierStep = { name: 'keys', kind: 'host-script', state: 'planned', outputs: {}, pending: ['private_key', 'gw1.private_key'], secretOutputs: ['private_key', 'gw1.private_key'] };

  it('refuses a secret output, given or pending, with deploy.step.secret_output', () => {
    for (const [text, earlier] of [['{steps.keys.gw1.private_key}', KEYS], ['{steps.keys.private_key.gw1}', KEYS], ['{steps.keys.private_key:json}', PLANNED]] as const) {
      expect(() => fillStepValues(text, { earlier: [earlier], refuseSecrets: true })).toThrow(expect.objectContaining({ code: 'deploy.step.secret_output', context: expect.objectContaining({ step: 'keys' }) }));
    }
  });

  it('fills a public output of the step and every output without refuseSecrets', () => {
    expect([fillStepValues('{steps.keys.region}', { earlier: [KEYS], refuseSecrets: true }).value, fillStepValues('{steps.keys.gw1.private_key}', { earlier: [KEYS] }).value]).toEqual(['fsn1', 'sk-gw1-value']);
  });
});

describe('fillStepRecord', () => {
  it('fills each value and names each waiting output once', () => {
    const planned: EarlierStep[] = [...EARLIER, { name: 'install', kind: 'host-script', state: 'planned', outputs: {}, pending: ['public_key'] }];
    expect(fillStepRecord({ A: '{steps.infra.production.region}', B: '{steps.install.public_key.gw1}', C: '{steps.install.public_key.gw2}' }, { earlier: planned })).toEqual({
      values: { A: 'fsn1', B: '{steps.install.public_key.gw1}', C: '{steps.install.public_key.gw2}' },
      waits: ['install.public_key'],
    });
  });
});

describe('readOutput', () => {
  it('reads an output key of any earlier step, and a step name with its key', () => {
    expect([readOutput(EARLIER, 'infra.production.mail_gateways'), readOutput(EARLIER, 'host0-keys.public_key.host-0')]).toEqual([GATEWAYS, 'pk-host0']);
  });

  it('throws deploy.step.values for an output no step gives', () => {
    expect(() => readOutput(EARLIER, 'infra.staging.mail_gateways')).toThrow(expect.objectContaining({ code: 'deploy.step.values' }));
  });
});
