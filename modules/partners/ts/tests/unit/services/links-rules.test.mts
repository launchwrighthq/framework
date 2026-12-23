import { describe, expect, it } from 'vitest';
import { LINK_PARAMS_MAX } from '../../../src/services/links-params.mts';
import { checkGoalPrompt, checkParams } from '../../../src/services/links-rules.mts';

const row = (name: string, extra: { from?: string; required?: boolean } = {}) => ({ name, enabled: true, required: false, ...extra });

describe('checkParams', () => {
  it.each([
    ['param_name', [row('_lead')]],
    ['param_name', [row('a__b')]],
    ['param_reserved', [row('ref')]],
    ['param_reserved', [row('landing')]],
    ['param_duplicate', [row('utm_source'), row('utm_source')]],
    ['param_source_ours', [row('custom', { from: 'utm_source' })]],
    ['param_source_custom', [row('mine', { from: 'yours' })]],
  ])('refuses a list with fault %s', (code, params) => {
    expect(() => checkParams(params)).toThrow(expect.objectContaining({ code: `partners.link.${code}` }));
  });

  it('takes a name of 32 characters and refuses a longer one', () => {
    expect(checkParams([row('n'.repeat(32))])).toHaveLength(1);
    expect(() => checkParams([row('n'.repeat(33))])).toThrow(expect.objectContaining({ code: 'partners.link.param_name' }));
  });

  it('refuses more rows than the cap', () => {
    const params = Array.from({ length: LINK_PARAMS_MAX + 1 }, (_, i) => row(`p${i}`));
    expect(() => checkParams(params)).toThrow(expect.objectContaining({ code: 'partners.link.params_max' }));
  });

  it('keeps a second source of a system name and drops a source equal to the name', () => {
    expect(checkParams([row('click_id', { from: 'gclid' }), row('sub1', { from: 'sub1' })])).toEqual([row('click_id', { from: 'gclid' }), row('sub1')]);
  });
});

describe('checkGoalPrompt', () => {
  it('fills the rank and the gate of a prompt and refuses an unknown ask', () => {
    expect(checkGoalPrompt({ ask: 'email', perDay: 2 })).toEqual({ ask: 'email', perDay: 2, rank: 0, gate: null });
    expect(() => checkGoalPrompt({ ask: 'fax', perDay: 1 })).toThrow(expect.objectContaining({ code: 'partners.link.goal_prompt' }));
  });
});
