import { FakeStateDriver } from '../../services/fake.mts';
import type { VideoDriver, VideoInfo, VideoSettings } from './contract.mts';

/** The `video` fake: an upload is ready at once. */
export class FakeVideoDriver extends FakeStateDriver<VideoSettings> implements VideoDriver {
  readonly videos = new Map<string, VideoInfo>();
  private next = 1;

  constructor(_cfg: Record<string, unknown> = {}) {
    super('video');
  }

  async upload(source: { url: string; name: string }): Promise<VideoInfo> {
    const info: VideoInfo = { id: `fake-video-${this.next++}`, name: source.name, state: 'ready' };
    this.videos.set(info.id, info);
    return info;
  }

  async get(id: string): Promise<VideoInfo | null> {
    return this.videos.get(id) ?? null;
  }

  async delete(id: string): Promise<void> {
    this.videos.delete(id);
  }

  playbackUrl(id: string): string {
    return `https://video.fake.invalid/${encodeURIComponent(id)}/playlist.m3u8`;
  }
}
