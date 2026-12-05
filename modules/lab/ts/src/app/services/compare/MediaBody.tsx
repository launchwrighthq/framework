import type { ReactNode } from 'react';
import type { MediaKind } from '../types.mts';

export interface MediaBodyProps {
  media: MediaKind;
  /** The URL of a media file, or the text itself for `text`. */
  value: unknown;
  label: string;
  /** For text, true when `value` is the URL of a text file. */
  textUrl?: boolean;
}

/** One output or item: a native player for audio and video, an image, or text. */
export function MediaBody({ media, value, label, textUrl }: MediaBodyProps): ReactNode {
  const src = String(value);
  if (media === 'audio') return <audio className="lab-media" controls preload="metadata" src={src} aria-label={label} />;
  if (media === 'video') return <video className="lab-media" controls preload="metadata" src={src} aria-label={label} />;
  if (media === 'image') return <img className="lab-media" src={src} alt={label} />;
  if (textUrl) return <iframe className="lab-media lab-media-text" src={src} title={label} />;
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return <pre className="lab-output-text">{text}</pre>;
}
