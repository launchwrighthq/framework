// The `max_tokens` of a call that sets none: `llm.maxTokensDefault`, with one warning per task
// when the fallback meets a model that thinks on every call.
import type { Logger } from '@launchwrighthq/kernel';
import type { Attempt } from './attempt-types.mts';
import { refusesDisabledThinking } from './model-data.mts';

export class MaxTokensDefault {
  /** The tasks that this process warned about: a log dedupe only. */
  private readonly warned = new Set<string>();

  constructor(
    private readonly value: number,
    private readonly log: Logger | undefined,
  ) {}

  /**
   * The `maxTokens` of a call: the request value, else none when the profile sets `maxTokens`
   * (the driver sends the profile value), else `llm.maxTokensDefault`. Thinking tokens count
   * toward the limit, so the fallback on an always-thinking model logs one warning per task.
   */
  of(task: string, requested: number | undefined, a: Attempt): number | undefined {
    if (requested !== undefined || a.profile.maxTokens !== undefined) return requested;
    if (refusesDisabledThinking(a.profile, a.model) && !this.warned.has(task)) {
      this.warned.add(task);
      this.log?.warn('llm call has no maxTokens and its model thinks on every call; set maxTokens on the request or the profile', {
        task,
        profile: a.profile.name,
        model: a.model,
        maxTokens: this.value,
      });
    }
    return this.value;
  }
}
