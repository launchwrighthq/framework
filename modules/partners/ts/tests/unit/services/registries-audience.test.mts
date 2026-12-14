import { describe, expect, it } from 'vitest';
import { partnerSourceRule, type PartnerSourceRule, registerPartnerSource } from '../../../src/services/registries-audience.mts';

describe('partnerSourceRule', () => {
  it('matches a held referral of a partner link only', () => {
    expect([
      partnerSourceRule.match({ referral: { token: 'r_0123456789', linkKind: 'partner' } }),
      partnerSourceRule.match({ referral: { token: 'r_0123456789', linkKind: 'user' } }),
      partnerSourceRule.match({ referral: null }),
    ]).toEqual([true, false, false]);
  });
});

describe('registerPartnerSource', () => {
  it('registers the rule in the source registry that it gets', () => {
    const rules: PartnerSourceRule[] = [];
    registerPartnerSource({ register: (rule) => rules.push(rule) });
    expect(rules).toEqual([partnerSourceRule]);
  });
});
