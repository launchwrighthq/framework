// Profiles from config, and the driver factories by driver name.
import type { ProfileConfig } from '../config.mts';
import { AnthropicChatDriver } from '../drivers/chat/anthropic.mts';
import type { ChatDriver } from '../drivers/chat/contract.mts';
import { FakeChatDriver } from '../drivers/chat/fake.mts';
import { GeminiChatDriver } from '../drivers/chat/gemini.mts';
import { OpenAiChatDriver } from '../drivers/chat/openai.mts';
import { KNOWN_HOSTS, OpenAiCompatibleChatDriver } from '../drivers/chat/openai-compatible.mts';
import type { DriverProfile } from './types.mts';

/** The chat driver that one driver name gives. A name without `chat` has no chat. */
export interface DriverFactories {
  chat?: (p: DriverProfile) => ChatDriver;
}

/** The built-in drivers. `LlmManager.extend()` adds or replaces one. */
export const BUILTIN_DRIVERS: Record<string, DriverFactories> = {
  anthropic: { chat: (p) => new AnthropicChatDriver(p) },
  openai: { chat: (p) => new OpenAiChatDriver(p) },
  'openai-compatible': { chat: (p) => new OpenAiCompatibleChatDriver(p) },
  gemini: { chat: (p) => new GeminiChatDriver(p) },
  fake: { chat: () => new FakeChatDriver() },
};

/** A profile with its defaults applied. */
export interface Profile extends DriverProfile {
  driver: string;
  keyRef?: string;
  defaultModel?: string;
  maxInflight?: number;
}

/** Drivers that bind a JSON schema by default. Any other driver asks for JSON in the prompt. */
const BINDS_SCHEMA = new Set(['anthropic', 'openai', 'gemini', 'fake']);

/**
 * A profile from config. Defaults: an `openai-compatible` profile named `deepseek`, `groq` or
 * `openrouter` gets the base URL of that host; `bindsSchema` is true for anthropic, openai, gemini
 * and fake, false for openai-compatible and any project driver.
 */
export function buildProfile(name: string, cfg: ProfileConfig, fetchFn?: typeof fetch): Profile {
  const baseUrl = cfg.baseUrl ?? (cfg.driver === 'openai-compatible' ? KNOWN_HOSTS[name] : undefined);
  return {
    name,
    driver: cfg.driver,
    ...(baseUrl ? { baseUrl } : {}),
    ...(cfg.keyRef ? { keyRef: cfg.keyRef } : {}),
    ...(cfg.defaultModel ? { defaultModel: cfg.defaultModel } : {}),
    timeoutMs: cfg.timeoutMs,
    ...(cfg.maxTokens ? { maxTokens: cfg.maxTokens } : {}),
    bindsSchema: cfg.bindsSchema ?? BINDS_SCHEMA.has(cfg.driver),
    alwaysThinks: cfg.alwaysThinks,
    noTemperature: cfg.noTemperature,
    ...(cfg.maxInflight ? { maxInflight: cfg.maxInflight } : {}),
    ...(cfg.providerOptions ? { providerOptions: cfg.providerOptions } : {}),
    ...(fetchFn ? { fetch: fetchFn } : {}),
  };
}

