// The rules of the wayfinding module: breadcrumb and pager.
import { FOCUS_RING, type KitCssPart, outlineControl } from './shared.mts';

export const WAYFINDING_PART: KitCssPart = {
  name: 'wayfinding',
  components: ['breadcrumb', 'pager'],
  contexts: [],
  // The outline box comes first: the pager rules below set its width and padding.
  css: `${outlineControl('.lw-pager__item')}
.lw-pager__item { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.lw-pager__item svg { width: 16px; height: 16px; flex: none; }
.lw-pager__item:focus-visible ${FOCUS_RING}

/* Wayfinding. */
.lw-breadcrumb { font: 13px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface-variant); }
.lw-breadcrumb__list { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; padding: 0; list-style: none; }
.lw-breadcrumb__item { display: inline-flex; align-items: center; gap: 8px; }
.lw-breadcrumb__separator { width: 14px; height: 14px; flex: none; }
.lw-breadcrumb__item a { color: inherit; text-decoration: none; }
.lw-breadcrumb__item a:hover { color: var(--lw-color-on-surface); }
.lw-breadcrumb__current { color: var(--lw-color-on-surface); }
.lw-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.lw-pager__item { min-width: 32px; padding: 0 8px; font-variant-numeric: tabular-nums; }
.lw-pager__item:hover:not(:disabled) { background: var(--lw-color-surface-container); }
.lw-pager__item:active:not(:disabled) { background: var(--lw-color-surface-container-high); transform: translateY(1px); }
.lw-pager__item:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-pager__item--current, .lw-pager__item--current:hover:not(:disabled) { background: var(--lw-color-on-surface); border-color: var(--lw-color-on-surface); color: var(--lw-color-surface-container-lowest); }
.lw-pager__item--current:active:not(:disabled) { background: color-mix(in srgb, var(--lw-color-on-surface), var(--lw-color-surface-container-lowest) calc(var(--lw-state-pressed) * 2)); }
.lw-pager__gap { padding: 0 4px; color: var(--lw-color-on-surface-variant); }
@media (prefers-reduced-motion: reduce) {
  .lw-pager__item { transition: none; }
  .lw-pager__item:active:not(:disabled) { transform: none; }
}
`,
};
