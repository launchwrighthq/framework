import { LaunchwrightError } from '@launchwrighthq/kernel';
import { BunnyApi } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { VIDEO_SPEC_VERSION, type VideoDriver, type VideoInfo, type VideoSettings, type VideoState } from './contract.mts';

interface VideoModel {
  guid: string;
  title: string;
  status: number;
}

/**
 * The video states of Bunny Stream (`VideoModelStatus`): 0 Created, 1 Uploaded, 2 Processing,
 * 3 Transcoding, 4 Finished, 5 Error, 6 UploadFailed, 7 JitSegmenting, 8 JitPlaylistsCreated.
 */
function stateOf(status: number): VideoState {
  if (status === 4 || status === 8) return 'ready';
  if (status === 5 || status === 6) return 'error';
  if (status === 0 || status === 1) return 'queued';
  return 'processing';
}

const info = (v: VideoModel): VideoInfo => ({ id: v.guid, name: v.title, state: stateOf(v.status) });

/**
 * Bunny Stream in the video library `videoLibraryId`, with the library API key `videoApiKey`.
 * `videoCdnHost` is the CDN hostname of the library (`vz-<id>.b-cdn.net`). The fetch call answers
 * with a status only, so `upload` finds the new video by its title, newest first.
 */
export class BunnyVideoDriver extends EdgeBaseDriver<VideoSettings> implements VideoDriver {
  private readonly api: BunnyApi;
  private readonly cdnHost: string;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'video', VIDEO_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'video');
    this.api.need('videoLibraryId');
    this.api.need('videoApiKey');
    this.cdnHost = this.api.need('videoCdnHost');
  }

  private lib(): string {
    return `/library/${encodeURIComponent(this.api.need('videoLibraryId'))}`;
  }

  async read(_s: VideoSettings): Promise<EdgeState> {
    return {};
  }

  async apply(_s: VideoSettings, _changes: readonly EdgeChange[]): Promise<void> {
    // Hosted video has no desired state.
  }

  async upload(source: { url: string; name: string }): Promise<VideoInfo> {
    const res = await this.api.call<{ success?: boolean; message?: string; id?: string }>(
      'POST',
      `${this.lib()}/videos/fetch`,
      { url: source.url, title: source.name },
      { service: 'video' },
    );
    if (res?.success === false) {
      throw new LaunchwrightError('edge.bunny.request', `Bunny Stream did not accept the video: ${res.message ?? 'no message'}`, { context: { name: source.name } });
    }
    if (typeof res?.id === 'string' && res.id !== '') return { id: res.id, name: source.name, state: 'queued' };
    const q = new URLSearchParams({ page: '1', itemsPerPage: '1', search: source.name, orderBy: 'date' });
    const page = await this.api.call<{ items?: VideoModel[] | null }>('GET', `${this.lib()}/videos?${q}`, undefined, { service: 'video' });
    const found = (page.items ?? []).find((v) => v.title === source.name);
    if (found === undefined) {
      throw new LaunchwrightError('edge.bunny.request', `Bunny Stream accepted the video "${source.name}", but the library has no video with that title`, {
        context: { name: source.name },
      });
    }
    return info(found);
  }

  async get(id: string): Promise<VideoInfo | null> {
    const v = await this.api.call<VideoModel | undefined>('GET', `${this.lib()}/videos/${encodeURIComponent(id)}`, undefined, { service: 'video', allow: [404] });
    return v === undefined ? null : info(v);
  }

  async delete(id: string): Promise<void> {
    await this.api.call('DELETE', `${this.lib()}/videos/${encodeURIComponent(id)}`, undefined, { service: 'video', allow: [404] });
  }

  playbackUrl(id: string): string {
    return `https://${this.cdnHost}/${encodeURIComponent(id)}/playlist.m3u8`;
  }
}
