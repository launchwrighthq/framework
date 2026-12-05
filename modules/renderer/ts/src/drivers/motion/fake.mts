import { BaseDriver } from '@launchwrighthq/kernel';
import { checkMotionInput, MOTION_SPEC_VERSION, type MotionDriver, type MotionFormat, type MotionInput } from './contract.mts';

const MAGIC: Record<MotionFormat, Uint8Array> = {
  mp4: Uint8Array.from([0, 0, 0, 0x18, ...Buffer.from('ftypisom', 'ascii')]),
  webm: Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]),
  gif: Uint8Array.from(Buffer.from('GIF89a', 'ascii')),
};

/** The `fake` motion driver for tests. It checks the input and gives the file signature of the format and the frame count. */
export class FakeMotionDriver extends BaseDriver implements MotionDriver {
  readonly calls: Array<{ frames: number; fps: number; format: MotionFormat; width: number; height: number }> = [];

  constructor(_cfg: Record<string, unknown> = {}) {
    super('fake', MOTION_SPEC_VERSION, []);
  }

  async encode(input: MotionInput): Promise<Uint8Array> {
    const size = checkMotionInput(input);
    this.calls.push({ frames: input.frames.length, fps: input.fps, format: input.format, ...size });
    const magic = MAGIC[input.format];
    const out = new Uint8Array(magic.length + 4);
    out.set(magic);
    new DataView(out.buffer).setUint32(magic.length, input.frames.length);
    return out;
  }
}
