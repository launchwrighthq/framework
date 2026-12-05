import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type ProcessRunner, spawnRunner } from '../../services/process.mts';
import { checkMotionInput, MOTION_SPEC_VERSION, type MotionDriver, type MotionFormat, type MotionInput } from './contract.mts';

/** Config `renderer.motion.drivers.ffmpeg`. */
export const ffmpegConfig = z.strictObject({
  /** The program: a name on the PATH or an absolute path. */
  binary: z.string().min(1).default('ffmpeg'),
  /** The longest run. A slower run is killed. */
  timeoutMs: z.number().int().positive().default(120_000),
  /** The constant rate factor of mp4 (libx264) and webm (libvpx-vp9). Lower is better and larger. */
  crf: z.number().int().min(0).max(63).default(23),
});
export type FfmpegConfig = z.infer<typeof ffmpegConfig>;

/** The codec arguments of each format. */
function codecArgs(format: MotionFormat, crf: number): string[] {
  switch (format) {
    case 'mp4':
      // yuv420p needs even sides; Telegram and browsers play this profile.
      return ['-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', String(crf), '-movflags', '+faststart'];
    case 'webm':
      return ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf), '-pix_fmt', 'yuva420p'];
    case 'gif':
      return ['-filter_complex', '[0:v]split[a][b];[a]palettegen[p];[b][p]paletteuse'];
  }
}

/** The ffmpeg arguments that read PNG frames from standard input and write `output`. */
export function ffmpegArgs(input: Pick<MotionInput, 'fps' | 'format'>, output: string, crf: number): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'image2pipe',
    '-c:v',
    'png',
    '-framerate',
    String(input.fps),
    '-i',
    'pipe:0',
    '-an',
    ...codecArgs(input.format, crf),
    output,
  ];
}

/**
 * The `ffmpeg` motion driver. It pipes the PNG frames into ffmpeg and reads the file that ffmpeg
 * writes in a new temporary folder, because an mp4 with `+faststart` needs a seekable output.
 * The runner comes from `PROCESS_RUNNER` when the container binds it, so tests need no ffmpeg.
 */
export class FfmpegMotionDriver extends BaseDriver implements MotionDriver {
  readonly config: FfmpegConfig;
  private readonly runner: ProcessRunner;

  constructor(cfg: Record<string, unknown> = {}, deps: { runner?: ProcessRunner } = {}) {
    super('ffmpeg', MOTION_SPEC_VERSION, []);
    this.config = ffmpegConfig.parse(cfg);
    this.runner = deps.runner ?? spawnRunner;
  }

  async encode(input: MotionInput): Promise<Uint8Array> {
    checkMotionInput(input);
    const dir = await mkdtemp(join(tmpdir(), 'lw-renderer-'));
    const output = join(dir, `out.${input.format}`);
    try {
      const args = ffmpegArgs(input, output, this.config.crf);
      const result = await this.runner(this.config.binary, args, {
        input: Buffer.concat(input.frames.map((f) => Buffer.from(f.buffer, f.byteOffset, f.byteLength))),
        timeoutMs: this.config.timeoutMs,
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (result.code !== 0) {
        throw new LaunchwrightError('renderer.motion.failed', `ffmpeg exited with code ${result.code ?? 'null (killed)'}: ${result.stderr.trim().slice(-500)}`, {
          context: { code: result.code, format: input.format, frames: input.frames.length },
        });
      }
      const bytes = await readFile(output).catch((cause: unknown) => {
        throw new LaunchwrightError('renderer.motion.failed', 'ffmpeg exited with code 0 but wrote no output file', { cause });
      });
      if (bytes.length === 0) throw new LaunchwrightError('renderer.motion.failed', 'ffmpeg wrote an empty output file');
      return new Uint8Array(bytes);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
