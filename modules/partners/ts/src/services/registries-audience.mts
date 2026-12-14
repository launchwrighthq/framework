// The Partner source of `audience`: an arrival through the token of a partner link. The capture of
// `referrals` marks the held referral with the kind of its link, so the rule reads no table. The
// types are structural, so `partners` loads without `audience`.

/** The part of a source input of `audience` that the rule reads. */
export interface ReferralInput {
  referral: Record<string, unknown> | null;
}

export interface PartnerSourceRule {
  name: string;
  source: string;
  channel: string;
  match(input: ReferralInput): boolean;
}

/** The rule: source `partner`, channel `partner`. */
export const partnerSourceRule: PartnerSourceRule = {
  name: 'partner',
  source: 'partner',
  channel: 'partner',
  match: (input) => input.referral?.linkKind === 'partner',
};

/** Registers the rule in `AUDIENCE_SOURCES` of `audience`, when the app has that module. */
export function registerPartnerSource(sources: { register(rule: PartnerSourceRule): unknown }): void {
  sources.register(partnerSourceRule);
}
