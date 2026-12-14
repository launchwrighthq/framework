// The source rules of other modules. A module registers its rule in `AUDIENCE_SOURCES`, such as
// the Partner rule of `partners`. The classifier runs the rules of `audience.sources` first, then
// these, in the order of registration, and then the framework rules.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { SourceRule } from './classify.mts';

export class SourceRuleRegistry {
  private readonly rules: SourceRule[] = [];

  /** Adds a rule. A second rule of one name throws `audience.source.duplicate`. */
  register(rule: SourceRule): this {
    if (this.rules.some((r) => r.name === rule.name)) {
      throw new LaunchwrightError('audience.source.duplicate', `A source rule "${rule.name}" is registered already.`, { context: { name: rule.name } });
    }
    this.rules.push(rule);
    return this;
  }

  /** Every registered rule, in the order of registration. */
  list(): readonly SourceRule[] {
    return this.rules;
  }
}
