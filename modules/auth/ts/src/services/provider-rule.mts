/** Config `auth.identities`: how many identities of one provider a user holds. */
export interface ProviderRule {
  /** True: one identity of each provider that `many` does not name. */
  onePerProvider: boolean;
  /** The providers of which a user may hold several, such as `device`. */
  many?: readonly string[] | undefined;
}

/** True when a user holds at most one identity of `provider`. */
export function holdsOne(rule: ProviderRule, provider: string): boolean {
  return rule.onePerProvider && rule.many?.includes(provider) !== true;
}
