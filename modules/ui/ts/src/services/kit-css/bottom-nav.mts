// The rules of the bottom navigation.
import { type KitCssPart, layer } from './shared.mts';

const HIDDEN = '{ position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }';

export const BOTTOM_NAV_PART: KitCssPart = {
  name: 'bottom-nav',
  components: ['bottom-nav'],
  contexts: [],
  // The root keeps the place of the fixed bar, so the end of the page stays clear of it.
  css: `.lw-bottom-nav { --lw-bottom-nav-inset: var(--lw-inset-bottom, env(safe-area-inset-bottom, 0px)); flex: none; height: calc(57px + var(--lw-bottom-nav-inset)); }
.lw-bottom-nav__bar {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  box-sizing: border-box;
  height: calc(57px + var(--lw-bottom-nav-inset));
  padding-bottom: var(--lw-bottom-nav-inset);
  border-top: 1px solid var(--lw-color-outline-variant);
  background: light-dark(var(--lw-color-surface-container-lowest), var(--lw-color-surface-container-low));
}
.lw-bottom-nav--fixed > .lw-bottom-nav__bar { position: fixed; inset: auto 0 0; z-index: var(--lw-layer-nav, 40); }
.lw-bottom-nav__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  min-height: var(--lw-hit, 44px);
  margin: 0;
  padding: 0 4px;
  border: 0;
  border-radius: var(--lw-radius-sm);
  background: none;
  color: var(--lw-color-on-surface-variant);
  font: 500 11px/14px var(--lw-font-sans);
  text-decoration: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: color var(--lw-motion-fast, 120ms) var(--lw-ease, ease), background-color var(--lw-motion-fast, 120ms) var(--lw-ease, ease);
}
@media (hover: hover) {
  .lw-bottom-nav__item:hover:not(:disabled) { background: ${layer('hover')}; color: var(--lw-color-on-surface); }
}
.lw-bottom-nav__item:active:not(:disabled) { background: ${layer('pressed')}; }
.lw-bottom-nav__item[aria-current], .lw-bottom-nav__item[aria-current]:hover:not(:disabled) { color: var(--lw-color-primary); }
/* The bar meets the edge of the screen, so the ring sits inside the item. */
.lw-bottom-nav__item:focus-visible { outline: none; box-shadow: inset 0 0 0 1px var(--lw-color-primary), inset 0 0 0 4px color-mix(in srgb, var(--lw-color-primary) 25%, transparent); }
.lw-bottom-nav__item:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-bottom-nav__icon { position: relative; display: grid; place-items: center; width: 24px; height: 24px; }
.lw-bottom-nav__icon > svg { width: 22px; height: 22px; }
.lw-bottom-nav__label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-bottom-nav__badge {
  position: absolute;
  inset-block-start: -4px;
  inset-inline-start: 14px;
  box-sizing: border-box;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-error);
  color: var(--lw-color-on-error);
  font: 600 10px/16px var(--lw-font-sans);
  font-variant-numeric: tabular-nums;
  text-align: center;
  white-space: nowrap;
}
.lw-bottom-nav__badge--dot { inset-block-start: 0; inset-inline-start: 17px; width: 8px; min-width: 8px; height: 8px; padding: 0; }
.lw-bottom-nav__hint ${HIDDEN}
@media (prefers-reduced-motion: reduce) {
  .lw-bottom-nav__item { transition: none; }
}
`,
};
