// The tone of a tag from its text, so a tag looks the same on every page with nothing stored.

/** The tones a tag can take. Their container pairs stay apart in light and in dark. */
export const TAG_TONES = ['info', 'success', 'warning', 'primary', 'neutral'] as const;
export type TagTone = (typeof TAG_TONES)[number];

/** The tone of a tag: an FNV-1a hash of `value` picks one of `TAG_TONES`. */
export function tagTone(value: string): TagTone {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) hash = Math.imul(hash ^ value.charCodeAt(i), 0x01000193) >>> 0;
  return TAG_TONES[hash % TAG_TONES.length] ?? 'neutral';
}
