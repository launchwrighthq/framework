// The flat env grammar: profiles, presets, task chains and the fallback from LLM_* keys.
import { envMarker } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { envKeys, FakeChatDriver, LLM_PRESETS, llmEnvConfig, LlmManager, MemoryLedger } from '../../../src/index.mts';

const FLAT_ENV = {
  LLM_ANTHROPIC_API_KEY: 'sk-ant-test',
  LLM_ANTHROPIC_MODEL: 'claude-sonnet-5',
  LLM_DEEPSEEK_API_KEY: 'sk-ds-test',
  LLM_DEEPSEEK_MODEL: 'deepseek-v4-flash',
  LLM_DEEPSEEK_MAX_TOKENS: '4096',
  LLM_LOCAL_API_KEY: 'none',
  LLM_LOCAL_BASE_URL: 'http://127.0.0.1:11434/v1',
  LLM_LOCAL_DEFAULT_MODEL: 'llama3',
  LLM_TASK_SUMMARY: 'deepseek:deepseek-v4-flash:thinking-disabled | anthropic',
  LLM_TASK_I18N_TRANSLATE: 'anthropic',
  LLM_TASK_FALLBACK: 'anthropic|deepseek',
  LLM_LOG_LEVEL: 'debug',
  OTHER_KEY: 'x',
};

describe('llmEnvConfig', () => {
  it('maps a flat env to profiles with presets, lower-case tasks and the fallback', () => {
    const cfg = llmEnvConfig(FLAT_ENV);
    expect(cfg.profiles['anthropic']).toMatchObject({ driver: LLM_PRESETS['anthropic']?.driver, keyRef: 'LLM_ANTHROPIC_API_KEY', defaultModel: FLAT_ENV.LLM_ANTHROPIC_MODEL });
    expect(cfg.profiles['deepseek']).toMatchObject({
      driver: LLM_PRESETS['deepseek']?.driver,
      baseUrl: LLM_PRESETS['deepseek']?.baseUrl,
      keyRef: 'LLM_DEEPSEEK_API_KEY',
      defaultModel: FLAT_ENV.LLM_DEEPSEEK_MODEL,
      maxTokens: Number(FLAT_ENV.LLM_DEEPSEEK_MAX_TOKENS),
    });
    expect(cfg.profiles['local']).toMatchObject({ driver: 'openai-compatible', baseUrl: FLAT_ENV.LLM_LOCAL_BASE_URL, defaultModel: FLAT_ENV.LLM_LOCAL_DEFAULT_MODEL });
    expect(Object.keys(cfg.profiles).sort()).toEqual(['anthropic', 'deepseek', 'local']);
    expect(cfg.tasks).toEqual({ summary: 'deepseek:deepseek-v4-flash:nothink|anthropic', i18n_translate: 'anthropic' });
    expect(cfg.fallback).toBe(FLAT_ENV.LLM_TASK_FALLBACK);
  });

  it('leaves out a chain, a number and a dialect whose value is an env marker, and keeps a marked base URL', () => {
    const env = Object.fromEntries(Object.keys(FLAT_ENV).map((key, i) => [key, envMarker(i)]));
    const cfg = llmEnvConfig({ ...env, LLM_DEEPSEEK_TIMEOUT_MS: envMarker(90), LLM_GROQ_DRIVER: envMarker(91), LLM_GROQ_MODEL: envMarker(92) });
    expect(cfg.tasks).toEqual({});
    expect(cfg.fallback).toBe('anthropic');
    expect(cfg.profiles['deepseek']).toMatchObject({ keyRef: 'LLM_DEEPSEEK_API_KEY', defaultModel: env['LLM_DEEPSEEK_MODEL'] });
    expect(cfg.profiles['local']?.baseUrl).toBe(env['LLM_LOCAL_BASE_URL']);
    expect(cfg.profiles['deepseek']).not.toHaveProperty('maxTokens');
    expect(cfg.profiles['deepseek']?.timeoutMs).toBe(cfg.profiles['groq']?.timeoutMs);
    expect(cfg.profiles['groq']?.driver).toBe(LLM_PRESETS['groq']?.driver);
  });

  it('gives a config that boots and routes a task with no chain to the fallback', async () => {
    const fake = new FakeChatDriver();
    const ledger = new MemoryLedger();
    const llm = new LlmManager(llmEnvConfig(FLAT_ENV), { keys: envKeys(FLAT_ENV), ledger }).extend('anthropic', { chat: () => fake });
    llm.checkDrivers();
    const result = await llm.chat('unlisted', { messages: [{ role: 'user', content: 'Hi.' }] });
    expect(result.route).toMatchObject({ source: 'fallback', profile: 'anthropic', model: FLAT_ENV.LLM_ANTHROPIC_MODEL });
    expect(fake.calls[0]?.apiKey).toBe(FLAT_ENV.LLM_ANTHROPIC_API_KEY);
  });

  it('leaves out a link of a profile without an API key and falls back to the default profile', () => {
    const cfg = llmEnvConfig({ LLM_ANTHROPIC_API_KEY: 'sk', LLM_ANTHROPIC_MODEL: 'm', LLM_DEEPSEEK_MODEL: 'deepseek-v4-flash', LLM_TASK_SCOPE: 'deepseek|anthropic', LLM_TASK_ONLY: 'deepseek' });
    expect(cfg.tasks).toEqual({ scope: 'anthropic', only: 'deepseek' });
    expect(cfg.fallback).toBe('anthropic');
  });

  it('reads _DRIVER as the API dialect and keeps the base URL of the preset', () => {
    const env = {
      AI_GROQ_DRIVER: 'openai',
      AI_GROQ_MODEL: 'g',
      AI_DEEPSEEK_DRIVER: 'OpenAI',
      AI_DEEPSEEK_MODEL: 'd',
      AI_OPENAI_DRIVER: 'openai',
      AI_OPENAI_MODEL: 'o',
      AI_OPENROUTER_DRIVER: 'anthropic',
      AI_OPENROUTER_MODEL: 'r',
      AI_ANTHROPIC_DRIVER: 'gemini',
      AI_ANTHROPIC_MODEL: 'a',
      AI_MINE_BASE_URL: 'https://llm.example.test/v1',
      AI_MINE_MODEL: 'x',
    };
    const cfg = llmEnvConfig(env, { prefix: 'AI' });
    const routes = Object.fromEntries(Object.entries(cfg.profiles).map(([name, p]) => [name, { driver: p.driver, baseUrl: p.baseUrl }]));
    expect(routes).toEqual({
      groq: { driver: 'openai-compatible', baseUrl: LLM_PRESETS['groq']?.baseUrl },
      deepseek: { driver: 'openai-compatible', baseUrl: LLM_PRESETS['deepseek']?.baseUrl },
      openai: { driver: 'openai', baseUrl: LLM_PRESETS['openai']?.baseUrl },
      openrouter: { driver: 'anthropic', baseUrl: LLM_PRESETS['openrouter']?.baseUrl },
      anthropic: { driver: 'anthropic', baseUrl: undefined },
      mine: { driver: 'openai-compatible', baseUrl: env.AI_MINE_BASE_URL },
    });
  });

  it('sends the key of the groq preset to the groq base URL when _DRIVER is openai', async () => {
    const env = { LLM_GROQ_API_KEY: 'gsk-test', LLM_GROQ_DRIVER: 'openai', LLM_GROQ_MODEL: 'llama-4', LLM_TASK_FALLBACK: 'groq' };
    const fake = new FakeChatDriver();
    const seen: string[] = [];
    const record = (driver: string) => ({
      chat: (p: { baseUrl?: string }) => {
        seen.push(`${driver} ${p.baseUrl ?? 'no base URL'}`);
        return fake;
      },
    });
    const llm = new LlmManager(llmEnvConfig(env), { keys: envKeys(env), ledger: new MemoryLedger() }).extend('openai-compatible', record('openai-compatible')).extend('openai', record('openai'));
    await llm.chat('summary', { messages: [{ role: 'user', content: 'Hi.' }] });
    expect(seen).toEqual([`openai-compatible ${LLM_PRESETS['groq']?.baseUrl}`]);
    expect(fake.calls[0]?.apiKey).toBe(env.LLM_GROQ_API_KEY);
  });

  it('fails a task whose links have no API key with a config error before any request', async () => {
    const env = { LLM_DEEPSEEK_MODEL: 'deepseek-v4-flash', LLM_ANTHROPIC_MODEL: 'claude-haiku-4-5', LLM_TASK_SCOPE: 'deepseek|anthropic' };
    const cfg = llmEnvConfig(env);
    expect(cfg.tasks).toEqual({ scope: 'deepseek|anthropic' });
    expect(cfg.fallback).toBeUndefined();
    const fake = new FakeChatDriver();
    const llm = new LlmManager(cfg, { keys: envKeys(env), ledger: new MemoryLedger() })
      .extend('openai-compatible', { chat: () => fake })
      .extend('anthropic', { chat: () => fake });
    await expect(llm.chat('scope', { messages: [{ role: 'user', content: 'Hi.' }] })).rejects.toMatchObject({ kind: 'config' });
    expect(fake.calls).toEqual([]);
  });

  it('keeps a part after the model that is no flag in the model id and names the env key of a colon', () => {
    expect(llmEnvConfig({ LLM_OPENAI_API_KEY: 'sk', LLM_OPENAI_MODEL: 'm', LLM_TASK_TAG: 'openai:json' }).tasks).toEqual({ tag: 'openai:json' });
    const env = { LLM_OPENROUTER_API_KEY: 'sk-or', LLM_OPENROUTER_MODEL: 'm', LLM_TASK_FREE: 'openrouter:deepseek/deepseek-r1:free' };
    expect(() => llmEnvConfig(env)).toThrow(
      expect.objectContaining({ code: 'llm.env.invalid', context: { key: 'LLM_TASK_FREE' }, message: expect.stringContaining('names model "deepseek/deepseek-r1:free", which holds a colon') }),
    );
  });

  it('reads a name with only _TIMEOUT_MS as no profile and keeps the timeout of a declared profile', () => {
    // A project may set LLM_REQUEST_TIMEOUT_MS for its own HTTP client.
    const env = { LLM_REQUEST_TIMEOUT_MS: '45000', LLM_DEEPSEEK_API_KEY: 'sk-ds-test', LLM_DEEPSEEK_MODEL: 'deepseek-v4-flash', LLM_DEEPSEEK_TIMEOUT_MS: '30000', LLM_TASK_I18N_TRANSLATE: 'deepseek' };
    const cfg = llmEnvConfig(env);
    expect(Object.keys(cfg.profiles)).toEqual(['deepseek']);
    expect(cfg.profiles['deepseek']?.timeoutMs).toBe(Number(env.LLM_DEEPSEEK_TIMEOUT_MS));
    expect(cfg.fallback).toBe('deepseek');
    new LlmManager(cfg, { keys: envKeys(env), ledger: new MemoryLedger() }).checkDrivers();
  });

  it('refuses a profile that sets both _MODEL and _DEFAULT_MODEL', () => {
    expect(() => llmEnvConfig({ LLM_OPENAI_MODEL: 'a', LLM_OPENAI_DEFAULT_MODEL: 'b' })).toThrow(expect.objectContaining({ code: 'llm.env.invalid' }));
  });

  it('names the profile keys of an invalid field value', () => {
    expect(() => llmEnvConfig({ LLM_OPENAI_MODEL: 'a', LLM_OPENAI_MAX_TOKENS: 'many' })).toThrow(expect.objectContaining({ code: 'llm.env.invalid', context: { key: 'LLM_OPENAI_*' } }));
  });
});

describe('envKeys', () => {
  it('reads a key by its env name and gives no key for an empty value', async () => {
    const keys = envKeys({ A_KEY: 'sk-a', B_KEY: '' });
    expect(await keys('A_KEY')).toBe('sk-a');
    expect(await keys('B_KEY')).toBeUndefined();
    expect(await keys('C_KEY')).toBeUndefined();
  });
});
