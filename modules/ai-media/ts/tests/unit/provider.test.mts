import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { AI_MEDIA_CONFIG, aiMediaProvider } from '../../src/index.mts';

/** The error of createApp (it validates the config) or of boot. Fails when both succeed. */
async function bootError(section: Record<string, unknown>): Promise<Error> {
  const boot = () => createApp({ providers: [aiMediaProvider], config: { 'ai-media': section } }).boot();
  return Promise.resolve().then(boot).then(
    () => {
      throw new Error('expected boot to fail');
    },
    (e: unknown) => e as Error,
  );
}

describe('aiMediaProvider', () => {
  it('binds the validated section', async () => {
    const section = {
      stt: { default: 'openai-compatible', drivers: { 'openai-compatible': { baseUrl: 'http://whisper.test/v1' } } },
      models: { tts: { studio: { driver: 'elevenlabs', languages: ['en'], extra: { voice: 'v1' } } } },
      modelsFile: 'models.toml',
    };
    const app = createApp({ providers: [aiMediaProvider], config: { 'ai-media': section } });
    await app.boot();
    const config = app.get(AI_MEDIA_CONFIG);
    expect(config.stt?.default).toBe('openai-compatible');
    expect(config.models?.tts?.studio).toEqual({ driver: 'elevenlabs', languages: ['en'], extra: { voice: 'v1' } });
  });

  it('binds the new kinds and a served engine', async () => {
    const section = {
      image_edit: { default: 'fake' },
      talking: { default: 'comfyui', drivers: { comfyui: { baseUrl: 'http://comfy.test:8188' } } },
      models: { image_edit: { default: { driver: 'comfyui', extra: { steps: 8 } } } },
      served: { chat: { model: 'Qwen/Qwen3-8B', servedModelName: 'chat', args: ['--enable-prefix-caching'] } },
    };
    const app = createApp({ providers: [aiMediaProvider], config: { 'ai-media': section } });
    await app.boot();
    const config = app.get(AI_MEDIA_CONFIG);
    expect(config.served?.chat).toEqual(section.served.chat);
    expect(config.models?.image_edit?.default).toEqual({ driver: 'comfyui', extra: { steps: 8 } });
  });

  it('takes the family of a served engine and refuses an unknown one', async () => {
    const served = { chat: { model: 'Qwen/Qwen3-8B', family: 'sglang' as const } };
    const app = createApp({ providers: [aiMediaProvider], config: { 'ai-media': { served } } });
    await app.boot();
    expect(app.get(AI_MEDIA_CONFIG).served?.chat?.family).toBe('sglang');
    const err = await bootError({ served: { chat: { model: 'm', family: 'tgi' } } });
    expect(err.message).toContain('"ai-media.served.chat.family"');
  });

  it('fails boot with BootError that names a served engine without a model', async () => {
    const err = await bootError({ served: { chat: { servedModelName: 'chat' } } });
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"ai-media.served.chat.model"');
  });

  it('boots with no section', async () => {
    const app = createApp({ providers: [aiMediaProvider], config: {} });
    await app.boot();
    expect(app.get(AI_MEDIA_CONFIG)).toEqual({});
  });

  it('fails boot with BootError that names a model role without a driver', async () => {
    const err = await bootError({ models: { stt: { default: { model: 'large-v3' } } } });
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"ai-media.models.stt.default.driver"');
  });

  it('fails boot with BootError that names an unknown kind and an unknown kind key', async () => {
    const kind = await bootError({ music: {} });
    expect(kind).toBeInstanceOf(BootError);
    expect(kind.message).toContain('ai-media');
    expect(kind.message).toContain('music');
    const key = await bootError({ stt: { driver: 'fake' } });
    expect(key.message).toContain('driver');
  });
});
