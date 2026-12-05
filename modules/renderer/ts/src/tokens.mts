import { token } from '@launchwrighthq/kernel';
import type { MotionManager, RasterManager } from './services/engines.mts';
import type { FileIdCache } from './services/file-ids.mts';
import type { ProcessRunner } from './services/process.mts';
import type { RendererService } from './services/renderer.mts';

/** The renderer: the template registry, the font registry, render, storage, `url()` and the queue job. */
export const RENDERER = token<RendererService>('renderer');
/** The `raster` drivers (SVG to PNG). */
export const RASTER = token<RasterManager>('renderer.raster');
/** The `motion` drivers (PNG frames to a video). */
export const MOTION = token<MotionManager>('renderer.motion');
/** Where Telegram `file_id`s of rendered images are kept. Default: `cache`. */
export const FILE_ID_CACHE = token<FileIdCache>('renderer.file_ids');
/** The process runner of the `ffmpeg` motion driver. Bind a fake in tests. */
export const PROCESS_RUNNER = token<ProcessRunner>('renderer.process_runner');
