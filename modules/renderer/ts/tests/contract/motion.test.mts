import { writeFile } from 'node:fs/promises';
import { runContract } from '@launchwrighthq/kernel/testing';
import { FakeMotionDriver, FfmpegMotionDriver, type ProcessRunner } from '../../src/index.mts';
import { motionContract } from '../../src/testing/index.mts';

/** A runner that plays ffmpeg: it writes the input bytes to the output path, the last argument. */
const fakeFfmpeg: ProcessRunner = async (_command, args, opts) => {
  await writeFile(args[args.length - 1] as string, opts.input);
  return { code: 0, stderr: '' };
};

runContract(motionContract, () => new FakeMotionDriver());
runContract(motionContract, () => new FfmpegMotionDriver({}, { runner: fakeFfmpeg }));
