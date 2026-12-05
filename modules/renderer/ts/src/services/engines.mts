import { type DriverFactory, Manager } from '@launchwrighthq/kernel';
import type { MotionDriver } from '../drivers/motion/contract.mts';
import { FakeMotionDriver } from '../drivers/motion/fake.mts';
import { FfmpegMotionDriver } from '../drivers/motion/ffmpeg.mts';
import type { RasterDriver } from '../drivers/raster/contract.mts';
import { FakeRasterDriver } from '../drivers/raster/fake.mts';
import { ResvgRasterDriver } from '../drivers/raster/resvg.mts';
import { PROCESS_RUNNER } from '../tokens.mts';

/** The `raster` drivers (SVG to PNG). Config `renderer.raster`. */
export class RasterManager extends Manager<RasterDriver> {
  protected readonly kind = 'renderer.raster';
  protected readonly drivers: Record<string, DriverFactory<RasterDriver>> = {
    resvg: (cfg) => new ResvgRasterDriver(cfg),
    fake: (cfg) => new FakeRasterDriver(cfg),
  };
}

/** The `motion` drivers (PNG frames to a video). Config `renderer.motion`. */
export class MotionManager extends Manager<MotionDriver> {
  protected readonly kind = 'renderer.motion';
  protected readonly drivers: Record<string, DriverFactory<MotionDriver>> = {
    ffmpeg: (cfg, c) => new FfmpegMotionDriver(cfg, c.has(PROCESS_RUNNER) ? { runner: c.get(PROCESS_RUNNER) } : {}),
    fake: (cfg) => new FakeMotionDriver(cfg),
  };
}
