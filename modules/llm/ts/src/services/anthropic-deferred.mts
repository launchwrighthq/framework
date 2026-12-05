import { BaseDriver } from '@launchwrighthq/kernel';
import { type ChatCall, type ChatDriver, type ChatEvent, type ChatResult, CHAT_SPEC_VERSION } from '../drivers/chat/contract.mts';
import type { DriverProfile } from './types.mts';

/** The anthropic chat driver: the contract with `listModels`. */
type AnthropicDriver = Required<ChatDriver>;

/** The part of `@launchwrighthq/llm/anthropic` that this file loads. */
interface AnthropicModule {
  AnthropicChatDriver: new (profile: DriverProfile) => AnthropicDriver;
}

/**
 * The `anthropic` chat driver of the manager. It loads `@launchwrighthq/llm/anthropic`, with the
 * Anthropic SDK, on its first call. The specifier is not a literal for TypeScript, so a program
 * that imports the `.` export loads no Anthropic SDK types.
 */
export class DeferredAnthropicChatDriver extends BaseDriver implements ChatDriver {
  private loaded: Promise<AnthropicDriver> | undefined;

  constructor(private readonly profile: DriverProfile) {
    super('anthropic', CHAT_SPEC_VERSION, ['tools', 'vision', 'schema', 'stream', 'thinking', 'cache', 'models']);
  }

  /** The driver with the SDK, built on the first call. */
  load(): Promise<AnthropicDriver> {
    this.loaded ??= (import('../drivers/chat/anthropic.mts' as string) as Promise<AnthropicModule>).then((m) => new m.AnthropicChatDriver(this.profile));
    return this.loaded;
  }

  async chat(call: ChatCall): Promise<ChatResult> {
    return (await this.load()).chat(call);
  }

  async *stream(call: ChatCall): AsyncIterable<ChatEvent> {
    yield* (await this.load()).stream(call);
  }

  async listModels(opts: { apiKey?: string; signal?: AbortSignal }): Promise<string[]> {
    return (await this.load()).listModels(opts);
  }
}
