// The openai-compatible chat driver: any /chat/completions host (deepseek, groq, openrouter,
// LiteLLM, ollama, vLLM). It needs a base URL; the profile names that know one are in KNOWN_HOSTS.
import { LlmError } from '../../services/errors.mts';
import type { DriverProfile } from '../../services/types.mts';
import type { ChatCall } from './contract.mts';
import { OpenAiChatDriver } from './openai.mts';

/** Base URLs of known hosts, by profile name. A profile with another name must set `baseUrl`. */
export const KNOWN_HOSTS: Record<string, string> = {
  deepseek: 'https://api.deepseek.com',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

/**
 * The openai-compatible chat driver. It differs from openai in these rules:
 * - The body has `max_tokens`, not `max_completion_tokens`.
 * - Thinking: a deepseek host gets `thinking: { type }`, an openrouter host gets `reasoning`,
 *   any other host gets `reasoning_effort` for an effort and nothing for `thinking: 'off'`.
 *   Use `providerOptions['openai-compatible']` for the switch of another host.
 * - The Responses API is not used.
 */
export class OpenAiCompatibleChatDriver extends OpenAiChatDriver {
  constructor(profile: DriverProfile) {
    if (!profile.baseUrl) {
      throw new LlmError({ kind: 'config', driver: 'openai-compatible', profile: profile.name, key: 'baseUrl' }, `Profile "${profile.name}" needs baseUrl.`, {
        code: 'llm.config',
      });
    }
    super(profile, 'openai-compatible');
  }

  protected override maxTokensField(): string {
    return 'max_tokens';
  }

  private host(): string {
    return new URL(this.baseUrl()).host;
  }

  protected override thinkingFields(call: ChatCall): Record<string, unknown> {
    const host = this.host();
    if (host.includes('deepseek')) {
      if (call.thinking === 'off') return { thinking: { type: 'disabled' } };
      if (call.thinking === 'on' || call.effort) return { thinking: { type: 'enabled' } };
      return {};
    }
    if (host.includes('openrouter')) {
      if (call.thinking === 'off') return { reasoning: { enabled: false } };
      if (call.effort) return { reasoning: { effort: call.effort === 'xhigh' || call.effort === 'max' ? 'high' : call.effort } };
      if (call.thinking === 'on') return { reasoning: { enabled: true } };
      return {};
    }
    return call.effort ? { reasoning_effort: call.effort } : {};
  }

  protected override options(call: Pick<ChatCall, 'providerOptions' | 'profileOptions'>): Record<string, unknown> {
    // The Responses API is openai only, so the `api` key is dropped here.
    return Object.fromEntries(Object.entries(super.options(call)).filter(([k]) => k !== 'api'));
  }
}
