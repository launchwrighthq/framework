import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';
import { pngSize } from '../../services/png.mts';

/** The version of the `motion` driver interface. A breaking change bumps it. */
export const MOTION_SPEC_VERSION = '1';

/** The containers that a motion driver writes. */
export const MOTION_FORMATS = ['mp4', 'webm', 'gif'] as const;
export type MotionFormat = (typeof MOTION_FORMATS)[number];

/** The highest frame rate that a motion driver accepts. */
export const MAX_FPS = 60;

export interface MotionInput {
  /** PNG frames of one size, in order. */
  frames: readonly Uint8Array[];
  /** Frames per second: an integer from 1 to 60. */
  fps: number;
  format: MotionFormat;
  signal?: AbortSignal;
}

/**
 * Turns PNG frames into a video or an animated image.
 * Errors: `renderer.motion.frames`, `renderer.motion.fps`, `renderer.motion.format`, `renderer.motion.failed`.
 */
export interface MotionDriver extends Driver {
  encode(input: MotionInput): Promise<Uint8Array>;
}

/** Checks the input of `encode`. Returns the frame size. Every driver calls it first. */
export function checkMotionInput(input: MotionInput): { width: number; height: number } {
  if (!(MOTION_FORMATS as readonly string[]).includes(input.format)) {
    throw new LaunchwrightError('renderer.motion.format', `Motion format "${input.format}" is not known. Use ${MOTION_FORMATS.join(', ')}.`, {
      context: { format: input.format },
    });
  }
  if (!Number.isInteger(input.fps) || input.fps < 1 || input.fps > MAX_FPS) {
    throw new LaunchwrightError('renderer.motion.fps', `fps must be an integer from 1 to ${MAX_FPS}, not ${input.fps}`, { context: { fps: input.fps } });
  }
  if (input.frames.length === 0) throw new LaunchwrightError('renderer.motion.frames', 'A motion needs one frame or more');
  let size: { width: number; height: number } | undefined;
  for (const [i, frame] of input.frames.entries()) {
    const s = pngSize(frame);
    if (s === null) throw new LaunchwrightError('renderer.motion.frames', `Frame ${i} is not a PNG`, { context: { frame: i } });
    if (size !== undefined && (s.width !== size.width || s.height !== size.height)) {
      throw new LaunchwrightError('renderer.motion.frames', `Frame ${i} is ${s.width}x${s.height}, but frame 0 is ${size.width}x${size.height}`, {
        context: { frame: i },
      });
    }
    size = s;
  }
  return size as { width: number; height: number };
}
