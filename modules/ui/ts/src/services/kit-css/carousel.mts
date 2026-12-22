// The rules of the carousel.
import { type KitCssPart, ON_ART } from './shared.mts';

/** The dark ground of a control over the art. */
const veil = (percent: number): string => `color-mix(in srgb, var(--lw-color-scrim) ${percent}%, transparent)`;

export const CAROUSEL_PART: KitCssPart = {
  name: 'carousel',
  components: ['carousel'],
  contexts: ['image'],
  css: `.lw-carousel { position: relative; min-width: 0; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-carousel__stage { position: relative; min-width: 0; overflow: hidden; border-radius: var(--lw-radius-md); }
.lw-carousel__track { display: flex; min-width: 0; overflow: auto hidden; overscroll-behavior-x: contain; scroll-snap-type: x mandatory; scrollbar-width: none; }
.lw-carousel__track::-webkit-scrollbar { display: none; }
.lw-carousel__track[data-dragging] { cursor: grabbing; }
.lw-carousel__track:focus-visible { outline: none; }
/* The slides cover a ring of the track, so the stage draws it over them. */
.lw-carousel__stage:has(> .lw-carousel__track:focus-visible)::after { content: ""; position: absolute; inset: 0; z-index: 2; border-radius: inherit; box-shadow: inset 0 0 0 2px var(--lw-color-primary), inset 0 0 0 4px var(--lw-color-surface); pointer-events: none; }
.lw-carousel__slide { flex: 0 0 100%; min-width: 0; scroll-snap-align: start; scroll-snap-stop: always; }
.lw-carousel__slide > .lw-image { border-radius: 0; }
.lw-carousel__arrow, .lw-carousel__play { display: grid; place-items: center; flex: none; box-sizing: border-box; margin: 0; padding: 0; border: 0; border-radius: var(--lw-radius-full); cursor: pointer; transition: background-color var(--lw-motion-fast, 120ms) var(--lw-ease, ease); }
.lw-carousel__arrow { position: absolute; top: calc(50% - 18px); z-index: 1; width: 36px; height: 36px; background: ${veil(55)}; color: ${ON_ART}; }
.lw-carousel__arrow[data-side="start"] { inset-inline-start: 12px; }
.lw-carousel__arrow[data-side="end"] { inset-inline-end: 12px; }
.lw-carousel__arrow svg { width: 20px; height: 20px; }
[dir="rtl"] .lw-carousel__arrow svg { transform: scaleX(-1); }
.lw-carousel__arrow:hover, .lw-carousel--art .lw-carousel__play:hover { background: ${veil(75)}; }
.lw-carousel__arrow:active, .lw-carousel--art .lw-carousel__play:active { background: ${veil(90)}; }
.lw-carousel__arrow:focus-visible, .lw-carousel--art .lw-carousel__play:focus-visible { outline: 2px solid ${ON_ART}; outline-offset: -3px; }
.lw-carousel__controls { display: flex; align-items: center; justify-content: center; gap: 4px; box-sizing: border-box; min-height: 28px; }
.lw-carousel--ground > .lw-carousel__controls { margin-top: 8px; }
.lw-carousel--art > .lw-carousel__controls { position: absolute; inset-inline: 0; bottom: 12px; z-index: 1; width: fit-content; max-width: calc(100% - 24px); margin-inline: auto; padding: 2px 6px; border-radius: var(--lw-radius-full); background: ${veil(55)}; }
.lw-carousel--art.lw-carousel--bars > .lw-carousel__controls { width: calc(100% - 24px); padding-inline: 10px; }
.lw-carousel__play { width: 24px; height: 24px; background: transparent; color: inherit; }
.lw-carousel--art .lw-carousel__play { color: ${ON_ART}; }
.lw-carousel__play svg { width: 14px; height: 14px; }
.lw-carousel--ground .lw-carousel__play:hover { background: var(--lw-color-surface-container); }
.lw-carousel--ground .lw-carousel__play:active { background: var(--lw-color-surface-container-high); }
.lw-carousel--ground .lw-carousel__play:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
/* A finger drags the slides, so a touch screen needs no arrows. */
@media (hover: none) {
  .lw-carousel__arrow { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .lw-carousel__arrow, .lw-carousel__play { transition: none; }
}
`,
};
