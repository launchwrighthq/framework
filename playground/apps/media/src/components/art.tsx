/** @jsxImportSource solid-js */
// Small drawings of the template: the open box of an empty list and the gem of the plans screen.
import { createUniqueId } from 'solid-js';

/** An open box in grey tones, for an empty list. */
export function EmptyBoxArt() {
  return (
    <svg class="media-art-box" viewBox="0 0 240 180" width="120" height="90" aria-hidden="true">
      <path d="M120 70 L200 46 L200 120 L120 168 Z" fill="#202020" />
      <path d="M120 70 L40 46 L40 120 L120 168 Z" fill="#2b2b2b" />
      <path d="M40 46 L120 22 L200 46 L120 70 Z" fill="#141414" />
      <path d="M40 46 L8 70 L88 94 L120 70 Z" fill="#363636" />
      <path d="M200 46 L232 70 L152 94 L120 70 Z" fill="#2f2f2f" />
      <path d="M40 46 L20 18 L100 0 L120 22 Z" fill="#303030" />
      <path d="M200 46 L220 18 L140 0 L120 22 Z" fill="#262626" />
    </svg>
  );
}

/** A cut gem in gold tones, for the plans screen. */
export function GemArt() {
  const id = createUniqueId();
  return (
    <svg class="media-art-gem" viewBox="0 0 120 100" width="72" height="60" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#fff1b8" />
          <stop offset=".55" stop-color="#f2c14e" />
          <stop offset="1" stop-color="#b9831d" />
        </linearGradient>
      </defs>
      <path d="M24 8 H96 L118 34 L60 96 L2 34 Z" fill={`url(#${id}-g)`} />
      <path d="M2 34 H118 M24 8 L42 34 L60 96 L78 34 L96 8 M42 34 L60 8 L78 34" fill="none" stroke="#8a5c0c" stroke-opacity=".45" stroke-width="2" />
    </svg>
  );
}
