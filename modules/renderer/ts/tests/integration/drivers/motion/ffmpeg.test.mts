// The ffmpeg motion driver with the real ffmpeg binary, which module.toml [testing] binaries lists.
import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { FfmpegMotionDriver, solidPng } from '../../../../src/index.mts';
import { motionContract } from '../../../../src/testing/index.mts';

describe('ffmpeg motion driver with the real ffmpeg', () => {
  runContract(motionContract, () => new FfmpegMotionDriver({}));

  it('writes an mp4 with an ftyp box', async () => {
    const d = new FfmpegMotionDriver({});
    const frames = [solidPng(64, 36, [255, 0, 0, 255]), solidPng(64, 36, [0, 0, 255, 255])];
    const out = await d.encode({ frames, fps: 2, format: 'mp4' });
    expect(Buffer.from(out.subarray(4, 8)).toString('latin1')).toBe('ftyp');
  });
});
