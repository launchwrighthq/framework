import { z } from '@launchwrighthq/kernel';
import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { VIDEO_SPEC_VERSION, type VideoDriver, type VideoInfo, type VideoSettings, type VideoState } from './contract.mts';

interface StreamWire {
  uid: string;
  meta?: { name?: string };
  status?: { state?: string };
}

export const config = z.looseObject({
  /** The playback host: `customer-<code>.cloudflarestream.com` of the account. */
  streamHost: z.string().min(1).default('videodelivery.net'),
});

function state(wire: StreamWire): VideoState {
  const s = wire.status?.state;
  if (s === 'ready') return 'ready';
  if (s === 'error') return 'error';
  if (s === 'inprogress' || s === 'downloading') return 'processing';
  return 'queued';
}

function info(wire: StreamWire, name?: string): VideoInfo {
  return { id: wire.uid, name: wire.meta?.name ?? name ?? '', state: state(wire) };
}

/** Cloudflare Stream of the account (`accountId`). Upload copies the video from a URL. */
export class CloudflareVideoDriver extends EdgeBaseDriver<VideoSettings> implements VideoDriver {
  private readonly api: CloudflareApi;
  private readonly host: string;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'video', VIDEO_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'video');
    this.api.account();
    this.host = config.parse(cfg).streamHost;
  }

  async read(_s: VideoSettings): Promise<EdgeState> {
    return {};
  }

  async apply(_s: VideoSettings, _changes: readonly EdgeChange[]): Promise<void> {
    // Hosted video has no desired state.
  }

  async upload(source: { url: string; name: string }): Promise<VideoInfo> {
    const wire = await this.api.call<StreamWire>('POST', `/accounts/${this.api.account()}/stream/copy`, { url: source.url, meta: { name: source.name } });
    return info(wire, source.name);
  }

  async get(id: string): Promise<VideoInfo | null> {
    const wire = await this.api.call<StreamWire | undefined>('GET', `/accounts/${this.api.account()}/stream/${encodeURIComponent(id)}`, undefined, { allow: [404] });
    return wire === undefined ? null : info(wire);
  }

  async delete(id: string): Promise<void> {
    await this.api.call('DELETE', `/accounts/${this.api.account()}/stream/${encodeURIComponent(id)}`, undefined, { allow: [404] });
  }

  playbackUrl(id: string): string {
    return `https://${this.host}/${encodeURIComponent(id)}/manifest/video.m3u8`;
  }
}
