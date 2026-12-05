// The spec versions and capabilities of the TS constants match the contract.py file of each
// Python driver kind. It reads the Python source, so it is a guard.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AI_MEDIA_KINDS, AI_MEDIA_SPEC_VERSIONS, type AiMediaCapabilities } from '../../src/index.mts';

const PY_DRIVERS = join(import.meta.dirname, '..', '..', '..', 'py', 'src', 'launchwright', 'ai_media', 'drivers');

describe('the TS constants match the Python contracts', () => {
  const capabilities: { [K in keyof AiMediaCapabilities]: AiMediaCapabilities[K][] } = {
    ffmpeg: ['copyCut'],
    stt: ['speakers', 'words'],
    tts: ['clone'],
    image: ['negativePrompt', 'seed'],
    image_edit: ['mask', 'seed'],
    video: ['imageToVideo', 'seed'],
    talking: ['prompt', 'seed'],
    guard: ['image', 'text'],
    likeness: ['face', 'voice'],
  };

  for (const kind of AI_MEDIA_KINDS) {
    it(`gives ${kind} the spec version and capabilities of Python`, async () => {
      const source = await readFile(join(PY_DRIVERS, kind, 'contract.py'), 'utf8');
      const version = /^[A-Z_]+_SPEC_VERSION = "(\d+)"$/m.exec(source)?.[1];
      expect(version).toBe(AI_MEDIA_SPEC_VERSIONS[kind]);
      const caps = /^CAPABILITIES = frozenset\(\{([^}]*)\}\)$/m.exec(source)?.[1] ?? '';
      const names = [...caps.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
      expect(names).toEqual(capabilities[kind]);
    });
  }
});
