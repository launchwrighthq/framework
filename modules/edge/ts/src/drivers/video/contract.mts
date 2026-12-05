import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `video` driver interface. A breaking change bumps it. */
export const VIDEO_SPEC_VERSION = '1';

/** `[video]` settings. Hosted video has no desired state; the section only picks the provider. */
export const videoSettings = z.strictObject({});
export type VideoSettings = z.infer<typeof videoSettings>;

export function videoState(_s: VideoSettings): EdgeState {
  return {};
}

export type VideoState = 'queued' | 'processing' | 'ready' | 'error';

export interface VideoInfo {
  id: string;
  name: string;
  state: VideoState;
}

/** Hosted video: the provider fetches, encodes and serves it. */
export interface VideoDriver extends EdgeDriver<VideoSettings> {
  /** Asks the provider to fetch the video at `url`. */
  upload(source: { url: string; name: string }): Promise<VideoInfo>;
  /** The video, or null when the provider does not have it. */
  get(id: string): Promise<VideoInfo | null>;
  /** Deletes the video. A missing video is not an error. */
  delete(id: string): Promise<void>;
  /** The HLS playlist URL. */
  playbackUrl(id: string): string;
}
