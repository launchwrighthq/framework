import type { MediaKind } from '../types.mts';

const EXTENSIONS: Record<string, MediaKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  svg: 'image',
  avif: 'image',
  mp3: 'audio',
  wav: 'audio',
  ogg: 'audio',
  m4a: 'audio',
  flac: 'audio',
  opus: 'audio',
  mp4: 'video',
  webm: 'video',
  mov: 'video',
};

/** The media kind of an output: a path or URL with a media extension, else text. */
export function mediaOf(value: unknown): MediaKind {
  if (typeof value !== 'string' || /\s/.test(value)) return 'text';
  const ext = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(value)?.[1]?.toLowerCase();
  return (ext ? EXTENSIONS[ext] : undefined) ?? 'text';
}
