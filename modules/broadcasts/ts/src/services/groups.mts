// The A/B groups of a campaign. A campaign may name an `abtests` test;
// each person gets the group that `abtests` draws for them, and each group gets its own words.
// `abtests` is an optional peer: the provider binds `BROADCAST_GROUPS` over its service when the
// package is installed and its provider is in the app. A project may bind its own instead.

/** The groups of the A/B tests, for the campaigns. */
export interface CampaignGroups {
  /** True when `test` is a known test. */
  has(test: string): boolean;
  /** The groups of `test`, the control first. */
  groups(test: string): readonly string[];
  /** The group of one user in `test`: the group of their first exposure, else the draw. */
  groupOf(test: string, subject: { tenantId: string; userId: string }): Promise<string>;
}

/** The part of the `abtests` service (`ABTESTS`) that the campaigns read. */
export interface AbtestsService {
  catalog: { has(test: string): boolean; get(test: string): { groups: readonly string[] } };
  /** The group that the launch answer gives the subject: the split of their tenant, the first exposure, the hash. */
  groupOf(test: string, subject: { tenantId: string; userId: string }): Promise<string>;
}

/** The campaign groups over the `abtests` service. Each person gets the group that the app shows them. */
export function abtestGroups(service: AbtestsService): CampaignGroups {
  return {
    has: (test) => service.catalog.has(test),
    groups: (test) => service.catalog.get(test).groups,
    groupOf: (test, subject) => service.groupOf(test, subject),
  };
}
