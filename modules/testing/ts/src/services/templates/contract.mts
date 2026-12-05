import type { TierTemplate } from './template.mts';

/** The `contract` tier: one file per driver kind binds each driver to the suite of the kind. */
export const contractTemplate: TierTemplate = {
  tier: 'contract',
  when: 'One file per driver kind runs the contract suite on every driver of the kind, fake included; a real driver runs on recorded HTTP.',
  ts: {
    path: 'tests/contract/{{kind}}.test.mts',
    header: '',
    imports: ["import { runContract } from '@launchwrighthq/kernel/testing';"],
    head: '',
    block: 'runContract({{suite}}, () => new {{driver}}());',
    once: true,
  },
  py: {
    path: 'tests/contract/test_{{kind}}.py',
    header: ['"""The {{kind}} contract on each driver of the kind.', '', 'Drivers: {{driver}}.', '"""'].join('\n'),
    imports: ['from launchwright.kernel.testing import contract_tests'],
    head: '',
    block: 'test_{{snake}} = contract_tests({{suite}}, {{driver}})',
    once: true,
  },
};
