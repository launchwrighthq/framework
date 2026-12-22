// The stylesheet of the Solid and the React kit. It names `--lw-*` variables only (renderCss),
// so it holds no colour and follows the theme in light and dark.

// The hover and press feedback of a clickable control. The last reduced-motion block turns it off.
const FEEDBACK = 'background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, color 120ms ease, transform 120ms ease';
// A disabled or loading button takes no hover and no press.
const LIVE = ':not(:disabled, [aria-disabled="true"], [aria-busy="true"])';
// A solid fill moves toward the ink: darker in light mode, lighter in dark mode, where the text on
// a solid fill is dark. Twice the state layer, so the change shows on a saturated fill.
const solid = (fill: string, state: 'hover' | 'pressed'): string =>
  `color-mix(in srgb, var(--lw-color-${fill}), var(--lw-color-on-surface) calc(var(--lw-state-${state}) * 2))`;
// A fill of the state layer on any ground: on-surface at the state share over transparent.
const layer = (state: 'hover' | 'pressed'): string => `color-mix(in srgb, var(--lw-color-on-surface) var(--lw-state-${state}), transparent)`;
// Leaves out an element whose actions row belongs to a sheet nested in it.
const OUTER = ':not(:has(.lw-sheet .lw-sheet__actions))';

/** The kit stylesheet. `lw theme build` writes it after the theme variables. */
export const KIT_CSS = `/* Kit components: @launchwrighthq/ui/solid and @launchwrighthq/ui/react. */
.lw-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 36px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: var(--lw-radius-sm);
  font: 500 14px/20px var(--lw-font-sans);
  white-space: nowrap;
  text-decoration: none;
  cursor: pointer;
  background: var(--lw-color-primary);
  color: var(--lw-color-on-primary);
  transition: ${FEEDBACK};
}
.lw-button:hover${LIVE} { background: ${solid('primary', 'hover')}; }
.lw-button:active${LIVE} { background: ${solid('primary', 'pressed')}; transform: translateY(1px); }
.lw-button:focus-visible, .lw-input__field:focus-visible, .lw-select__field:focus-visible, .lw-checkbox__box:focus-visible,
.lw-toggle:focus-visible, .lw-tabs__tab:focus-visible, .lw-tabs__panel:focus-visible, .lw-menu__item:focus-visible,
.lw-toast__close:focus-visible, .lw-dialog:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-button:disabled, .lw-button[aria-disabled="true"] { cursor: not-allowed; opacity: 0.5; }
.lw-button--secondary { background: var(--lw-color-surface-container-lowest); color: var(--lw-color-on-surface); border-color: var(--lw-color-outline-variant); box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent); }
.lw-button--secondary:hover${LIVE} { background: var(--lw-color-surface-container); border-color: var(--lw-color-outline); }
.lw-button--secondary:active${LIVE} { background: var(--lw-color-surface-container-high); }
.lw-button--ghost { background: transparent; color: var(--lw-color-on-surface); }
.lw-button--ghost:hover${LIVE} { background: ${layer('hover')}; }
.lw-button--ghost:active${LIVE} { background: ${layer('pressed')}; }
.lw-button--danger { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-button--danger:hover${LIVE} { background: ${solid('danger', 'hover')}; }
.lw-button--danger:active${LIVE} { background: ${solid('danger', 'pressed')}; }
.lw-button--sm { height: 32px; padding: 0 12px; }
.lw-button svg { flex: none; width: 16px; height: 16px; }
.lw-button--sm:has(> svg:first-child) { padding-left: 10px; }
.lw-button--lg { height: 44px; padding: 0 20px; font-size: 15px; }

.lw-input, .lw-select { display: grid; gap: 4px; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-input__label, .lw-select__label { font-weight: 500; }
.lw-input__field, .lw-select__field {
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lw-color-shadow) 5%, transparent);
  color: var(--lw-color-on-surface);
  font: inherit;
}
.lw-input__field:focus-visible, .lw-select__field:focus-visible, .lw-textarea__field:focus-visible, .lw-combobox__field:focus-visible,
.lw-code-input__field:focus-visible { border-color: var(--lw-color-primary); }
.lw-select__control { position: relative; display: grid; }
.lw-select__control > .lw-select__field { appearance: none; padding-right: 36px; cursor: pointer; }
.lw-select__chevron { position: absolute; top: 50%; right: 12px; width: 16px; height: 16px; transform: translateY(-50%); color: var(--lw-color-on-surface-variant); pointer-events: none; }
.lw-select__field:disabled, .lw-input__field:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-input__field::placeholder { color: var(--lw-color-on-surface-variant); }
.lw-input__field[aria-invalid="true"], .lw-select__field[aria-invalid="true"] { border-color: var(--lw-color-error); }
.lw-input__hint { color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-input__error, .lw-select__error { color: var(--lw-color-error); font-size: 12px; }

.lw-checkbox { display: inline-flex; align-items: center; gap: 8px; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); cursor: pointer; }
.lw-checkbox__box { width: 18px; height: 18px; margin: 0; accent-color: var(--lw-color-primary); }

.lw-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: none;
  font: 14px/1.4 var(--lw-font-sans);
  color: var(--lw-color-on-surface);
  cursor: pointer;
}
.lw-toggle__track {
  position: relative;
  width: 44px;
  height: 24px;
  border: 2px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-surface-container-highest);
  transition: ${FEEDBACK};
}
.lw-toggle__thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 14px;
  height: 14px;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-outline);
  transition: transform 120ms ease;
}
.lw-toggle[aria-checked="true"] .lw-toggle__track { border-color: var(--lw-color-primary); background: var(--lw-color-primary); }
.lw-toggle[aria-checked="true"] .lw-toggle__thumb { background: var(--lw-color-on-primary); transform: translateX(20px); }
.lw-toggle:hover:not(:disabled) .lw-toggle__track { border-color: var(--lw-color-on-surface-variant); }
.lw-toggle:active:not(:disabled) .lw-toggle__track { background: var(--lw-color-outline-variant); }
.lw-toggle[aria-checked="true"]:hover:not(:disabled) .lw-toggle__track { border-color: ${solid('primary', 'hover')}; background: ${solid('primary', 'hover')}; }
.lw-toggle[aria-checked="true"]:active:not(:disabled) .lw-toggle__track { border-color: ${solid('primary', 'pressed')}; background: ${solid('primary', 'pressed')}; }
.lw-toggle:disabled { cursor: not-allowed; opacity: 0.5; }

.lw-dialog__backdrop { position: fixed; inset: 0; display: grid; place-items: center; padding: 16px; background: var(--lw-scrim); z-index: 50; }
.lw-dialog {
  width: min(560px, 100%);
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 24px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-lg);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/1.5 var(--lw-font-sans);
}
.lw-dialog__title { margin: 0 0 12px; font-size: 18px; font-weight: 500; }
.lw-dialog__description { margin: 0 0 16px; color: var(--lw-color-on-surface-variant); }

.lw-toast__region { position: fixed; right: 16px; bottom: 16px; display: grid; gap: 8px; z-index: 60; }
.lw-toast {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 280px;
  padding: 12px 16px;
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-inverse-surface);
  color: var(--lw-color-inverse-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/1.4 var(--lw-font-sans);
}
.lw-toast--error { background: var(--lw-color-danger-container); color: var(--lw-color-on-danger-container); }
.lw-toast--warning { background: var(--lw-color-warning-container); color: var(--lw-color-on-warning-container); }
.lw-toast--info { background: var(--lw-color-info-container); color: var(--lw-color-on-info-container); }
.lw-toast__message { flex: 1; }
.lw-toast__close { display: inline-grid; place-items: center; margin: -4px; padding: 4px; border: 0; border-radius: var(--lw-radius-sm); background: none; color: inherit; font: inherit; cursor: pointer; transition: ${FEEDBACK}; }
.lw-toast__close:hover { background: color-mix(in srgb, currentColor calc(var(--lw-state-hover) * 2), transparent); }
.lw-toast__close:active { background: color-mix(in srgb, currentColor calc(var(--lw-state-pressed) * 2), transparent); }
.lw-toast__close svg { width: 16px; height: 16px; }

.lw-tooltip { position: relative; display: inline-flex; }
.lw-tooltip:has(> .lw-overflow-text) { display: flex; min-width: 0; max-width: 100%; }
.lw-tooltip__bubble {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 8px;
  border-radius: 8px;
  background: var(--lw-color-inverse-surface);
  color: var(--lw-color-inverse-on-surface);
  font: 12px/1.4 var(--lw-font-sans);
  white-space: nowrap;
  pointer-events: none;
  z-index: 40;
}
.lw-tooltip__bubble[hidden] { display: none; }

.lw-tabs { position: relative; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-tabs__list { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-tabs__list::-webkit-scrollbar { display: none; }
.lw-tabs__tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: var(--lw-radius-sm) var(--lw-radius-sm) 0 0;
  background: none;
  color: var(--lw-color-on-surface-variant);
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: ${FEEDBACK};
}
.lw-tabs__tab:hover:not(:disabled) { background: ${layer('hover')}; color: var(--lw-color-on-surface); }
.lw-tabs__tab:active:not(:disabled) { background: ${layer('pressed')}; }
/* The list scrolls, so it clips an outer ring: the ring of a tab sits inside the tab. */
.lw-tabs__tab:focus-visible { box-shadow: inset 0 0 0 1px var(--lw-color-primary), inset 0 0 0 4px color-mix(in srgb, var(--lw-color-primary) 25%, transparent); }
.lw-tabs__tab[aria-selected="true"] { color: var(--lw-color-on-surface); border-bottom-color: var(--lw-color-on-surface); }
.lw-tabs__tab:disabled { cursor: not-allowed; opacity: 0.5; }
.lw-tabs__panel { min-width: 0; padding: 20px 0 0; }
.lw-tabs__panel > * + * { margin-top: 20px; }
.lw-tabs__panel .lw-tabs__tab { height: 32px; font-size: 13px; }
.lw-tabs__scroll {
  display: none;
  position: absolute;
  top: 0;
  z-index: 1;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 36px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--lw-color-on-surface-variant);
  cursor: pointer;
}
.lw-tabs__scroll[data-side="start"] { inset-inline-start: 0; }
.lw-tabs__scroll[data-side="end"] { inset-inline-end: 0; }
.lw-tabs__scroll:hover { color: var(--lw-color-on-surface); }
.lw-tabs__scroll:active { background: ${layer('pressed')}; }
.lw-tabs__scroll svg { width: 16px; height: 16px; }
.lw-tabs__scroll:dir(rtl) svg { transform: scaleX(-1); }
.lw-tabs__panel .lw-tabs__scroll { height: 32px; }
/* The scroll buttons show only where the pointer hovers. On a touch screen the reader swipes. */
@media (hover: hover) and (pointer: fine) {
  .lw-tabs[data-overflow="start"] > .lw-tabs__scroll[data-side="start"], .lw-tabs[data-overflow="both"] > .lw-tabs__scroll[data-side="start"],
  .lw-tabs[data-overflow="end"] > .lw-tabs__scroll[data-side="end"], .lw-tabs[data-overflow="both"] > .lw-tabs__scroll[data-side="end"] { display: flex; }
}
.lw-tabs[data-overflow="start"] > .lw-tabs__list { mask-image: linear-gradient(to right, transparent, black 48px); }
.lw-tabs[data-overflow="end"] > .lw-tabs__list { mask-image: linear-gradient(to right, black calc(100% - 48px), transparent); }
.lw-tabs[data-overflow="both"] > .lw-tabs__list { mask-image: linear-gradient(to right, transparent, black 48px, black calc(100% - 48px), transparent); }
.lw-tabs[data-overflow="start"]:dir(rtl) > .lw-tabs__list { mask-image: linear-gradient(to left, transparent, black 48px); }
.lw-tabs[data-overflow="end"]:dir(rtl) > .lw-tabs__list { mask-image: linear-gradient(to left, black calc(100% - 48px), transparent); }
@media (prefers-reduced-motion: no-preference) {
  .lw-tabs__list { scroll-behavior: smooth; }
}

.lw-menu { position: relative; display: inline-block; }
.lw-menu__list {
  position: fixed;
  inset: auto;
  min-width: 180px;
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  list-style: none;
  z-index: 40;
}
.lw-menu__item {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--lw-color-on-surface);
  font: 14px/1.4 var(--lw-font-sans);
  text-align: left;
  cursor: pointer;
  transition: ${FEEDBACK};
}
.lw-menu__item:hover, .lw-menu__item:focus { background: ${layer('hover')}; outline: none; }
.lw-menu__item:active:not(:disabled) { background: ${layer('pressed')}; }
.lw-menu__item:disabled { cursor: not-allowed; opacity: 0.5; }

.lw-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-surface-container-highest);
  white-space: nowrap;
  color: var(--lw-color-on-surface);
  font: 500 12px/1 var(--lw-font-sans);
}
.lw-badge svg { width: 12px; height: 12px; }
.lw-badge--primary { background: var(--lw-color-primary); color: var(--lw-color-on-primary); }
.lw-badge--secondary { background: var(--lw-color-secondary-container); color: var(--lw-color-on-secondary-container); }
.lw-badge--tertiary { background: var(--lw-color-tertiary); color: var(--lw-color-on-tertiary); }
.lw-badge--error { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-badge--success { background: var(--lw-color-success); color: var(--lw-color-on-success); }
.lw-badge--warning { background: var(--lw-color-warning); color: var(--lw-color-on-warning); }
.lw-badge--info { background: var(--lw-color-info); color: var(--lw-color-on-info); }

/* Both states align by the middle: the placeholder has no text, so its baseline would move the line. */
.lw-count { position: relative; vertical-align: middle; font-variant-numeric: tabular-nums; }
.lw-count__label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

.lw-avatar {
  display: inline-grid;
  place-items: center;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-primary-container);
  color: var(--lw-color-on-primary-container);
  font: 500 16px/1 var(--lw-font-sans);
}
.lw-avatar--sm { width: 32px; height: 32px; font-size: 13px; }
.lw-avatar--lg { width: 56px; height: 56px; font-size: 22px; }
.lw-avatar__image { width: 100%; height: 100%; object-fit: cover; }

.lw-skeleton {
  display: block;
  height: 1em;
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-highest);
}
.lw-skeleton--circle { border-radius: var(--lw-radius-full); }
.lw-count--loading { display: inline-block; width: 32px; height: 20px; border-radius: var(--lw-radius-full); }
/* The one shimmer of every loading placeholder. */
.lw-skeleton, .lw-chart-skeleton__ghost, .lw-chart-skeleton__swatch, .lw-map-skeleton__land { animation: lw-shimmer 1.4s ease-in-out infinite; }
@keyframes lw-shimmer { 50% { opacity: 0.5; } }
@media (prefers-reduced-motion: reduce) {
  .lw-skeleton, .lw-chart-skeleton__ghost, .lw-chart-skeleton__swatch, .lw-map-skeleton__land, .lw-spinner { animation: none; }
  .lw-card__progress::after { width: 100%; animation: none; }
  .lw-toggle__thumb { transition: none; }
}

.lw-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-md);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: var(--lw-shadow-card);
  color: var(--lw-color-on-surface);
  font: 14px/1.5 var(--lw-font-sans);
}
.lw-card__actions { display: flex; align-items: center; gap: 8px; }
.lw-card > * { min-width: 0; }
.lw-card__body { min-width: 0; }
.lw-card__body > * + * { margin-top: 16px; }
/* A refetch: the last answer stays at 60 % under a 2 px bar at the top of the card. */
.lw-card--refreshing { position: relative; }
.lw-card--refreshing > .lw-card__body { opacity: 0.6; transition: opacity 150ms ease; }
/* The element covers the card inside its 1 px border, so the card curve clips the bar. The card itself never clips: a menu may leave it. */
.lw-card__progress { position: absolute; inset: 0; overflow: hidden; pointer-events: none; border-radius: calc(var(--lw-radius-md) - 1px); }
.lw-card__progress::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px; background: color-mix(in srgb, var(--lw-color-primary) 20%, transparent); }
.lw-card__progress::after { content: ""; position: absolute; top: 0; left: 0; width: 30%; height: 2px; background: var(--lw-color-primary); animation: lw-progress 1.1s ease-in-out infinite; }
@keyframes lw-progress { from { transform: translateX(-100%); } to { transform: translateX(340%); } }

.lw-toast--success { background: var(--lw-color-success-container); color: var(--lw-color-on-success-container); }
.lw-toast__region--top { top: 16px; bottom: auto; left: 50%; right: auto; transform: translateX(-50%); }
.lw-toast__region--top-end { top: 16px; bottom: auto; }
.lw-toast__region--bottom { left: 50%; right: auto; transform: translateX(-50%); }
/* While a modal overlay is open: away from the actions at the bottom of a dialog. It follows the placement rules, so it wins. */
.lw-toast__region--clear { top: 16px; bottom: auto; left: 50%; right: auto; transform: translateX(-50%); }

/* Overlays: sheet, popover and the reason dialog. */
.lw-sheet__backdrop { position: fixed; inset: 0; display: flex; background: var(--lw-scrim); z-index: 50; }
.lw-sheet {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(480px, 100%);
  max-height: 100%;
  overflow: auto;
  margin-left: auto;
  padding: 24px;
  background: var(--lw-color-surface-container-low);
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  font: 14px/1.5 var(--lw-font-sans);
}
.lw-sheet--left { margin-left: 0; margin-right: auto; }
.lw-sheet--bottom { width: 100%; max-height: 85vh; margin: auto 0 0; border-radius: var(--lw-radius-lg) var(--lw-radius-lg) 0 0; }
.lw-sheet:is(.lw-sheet--sm, .lw-sheet--md, .lw-sheet--lg, .lw-sheet--xl, .lw-sheet--2xl, .lw-sheet--3xl) { box-sizing: border-box; }
.lw-sheet--sm { width: min(384px, 100%); }
.lw-sheet--md { width: min(448px, 100%); }
.lw-sheet--lg { width: min(512px, 100%); }
.lw-sheet--xl { width: min(576px, 100%); }
.lw-sheet--2xl { width: min(672px, 100%); }
.lw-sheet--3xl { width: min(768px, 100%); }
/* The actions row may sit deep in the body, in a form. Each element from the panel down to the row
   becomes a column that fills the panel, so the row reaches the bottom of a short body too. A sheet
   that only holds another sheet with actions, and that other panel, stay out. */
.lw-sheet:has(.lw-sheet__actions)${OUTER} { padding-bottom: 0; scroll-padding-bottom: 72px; }
.lw-sheet__body:has(.lw-sheet__actions)${OUTER},
.lw-sheet__body :has(.lw-sheet__actions):not(.lw-sheet, [hidden])${OUTER} { display: flex; flex: 1 0 auto; flex-direction: column; align-items: stretch; }
.lw-sheet__body:has(> .lw-sheet__actions), .lw-sheet__body :has(> .lw-sheet__actions) { gap: 16px; }
.lw-sheet__actions {
  position: sticky;
  bottom: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin: auto -24px 0;
  padding: 16px 24px;
  border-top: 1px solid var(--lw-color-outline-variant);
  background: var(--lw-color-surface-container-low);
}
.lw-sheet__actions > :is(p, span):first-child:not(.lw-tooltip) { min-width: 0; margin: 0 auto 0 0; color: var(--lw-color-on-surface-variant); }
.lw-sheet__header { display: flex; align-items: center; gap: 8px; }
.lw-sheet__title { flex: 1; margin: 0; font-size: 20px; font-weight: 500; }
.lw-sheet__description { margin: 0; color: var(--lw-color-on-surface-variant); }
.lw-sheet__close { display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: var(--lw-radius-sm); background: none; color: inherit; cursor: pointer; transition: ${FEEDBACK}; }
.lw-sheet__close:hover { background: var(--lw-color-surface-container); }
.lw-sheet__close:active { background: var(--lw-color-surface-container-high); }
.lw-sheet__close svg { width: 16px; height: 16px; }
.lw-sheet__close:focus-visible, .lw-sheet:focus-visible, .lw-popover__trigger:focus-visible, .lw-menu__trigger:focus-visible, .lw-copy-button:focus-visible,
.lw-info-tooltip:focus-visible, .lw-toggle-group__item:focus-visible, .lw-pager__item:focus-visible, .lw-textarea__field:focus-visible,
.lw-combobox__field:focus-visible, .lw-code-input__field:focus-visible, .lw-overflow-text:focus-visible { outline: none; box-shadow: var(--lw-focus-ring); }
.lw-popover { position: relative; display: inline-block; }
.lw-popover__trigger, .lw-menu__trigger, .lw-copy-button, .lw-toggle-group__item, .lw-pager__item {
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: transparent;
  color: var(--lw-color-on-surface);
  font: 500 14px/1 var(--lw-font-sans);
  white-space: nowrap;
  flex: none;
  cursor: pointer;
  transition: ${FEEDBACK};
}
.lw-copy-button, .lw-pager__item { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.lw-copy-button svg, .lw-pager__item svg { width: 16px; height: 16px; flex: none; }
.lw-popover__trigger:hover, .lw-menu__trigger:hover, .lw-copy-button:hover, .lw-toggle-group__item:hover { background: var(--lw-color-surface-container); }
.lw-popover__trigger:active, .lw-menu__trigger:active, .lw-copy-button:active, .lw-toggle-group__item:active { background: var(--lw-color-surface-container-high); transform: translateY(1px); }
.lw-popover__panel {
  position: fixed;
  inset: auto;
  margin: 0;
  min-width: 220px;
  padding: 12px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  box-shadow: var(--lw-shadow-3);
  z-index: 40;
}
.lw-popover__panel[hidden] { display: none; }
.lw-reason { display: grid; gap: 16px; }
.lw-reason__actions { display: flex; justify-content: flex-end; gap: 8px; }
.lw-confirm { display: grid; gap: 16px; }
.lw-confirm__actions { display: flex; justify-content: flex-end; gap: 8px; }
.lw-qr { display: block; max-width: 100%; height: auto; border-radius: var(--lw-radius-sm); }

/* Inputs. */
.lw-textarea, .lw-field, .lw-combobox, .lw-code-input { position: relative; display: grid; gap: 4px; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-textarea__label, .lw-field__label, .lw-combobox__label, .lw-code-input__label { font-weight: 500; }
.lw-textarea__field, .lw-combobox__field, .lw-code-input__field {
  padding: 8px 12px;
  border: 1px solid var(--lw-color-outline);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
  color: var(--lw-color-on-surface);
  font: inherit;
}
.lw-textarea__field { min-height: 88px; resize: vertical; }
.lw-textarea__field[aria-invalid="true"] { border-color: var(--lw-color-error); }
.lw-textarea__hint, .lw-field__hint { color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-textarea__error, .lw-field__error { color: var(--lw-color-error); font-size: 12px; }
.lw-code-input__field { width: 12ch; font-family: var(--lw-font-mono); letter-spacing: 0.3em; }
.lw-combobox__list, .lw-multi-select__list {
  margin: 0;
  padding: 4px 0;
  list-style: none;
}
.lw-combobox__list {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  max-height: 280px;
  overflow: auto;
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container);
  box-shadow: var(--lw-shadow-3);
  z-index: 40;
}
.lw-combobox__list[hidden] { display: none; }
.lw-combobox__option { padding: 8px 12px; cursor: pointer; }
.lw-combobox__option--active, .lw-combobox__option:hover { background: color-mix(in srgb, var(--lw-color-on-surface) var(--lw-state-hover), transparent); }
.lw-combobox__option:active:not([aria-disabled="true"]) { background: ${layer('pressed')}; }
.lw-combobox__option[aria-selected="true"] { font-weight: 600; }
.lw-combobox__option[aria-disabled="true"] { cursor: not-allowed; opacity: 0.5; }
.lw-combobox__empty { padding: 8px 12px; color: var(--lw-color-on-surface-variant); }
.lw-multi-select { display: inline-block; }
.lw-multi-select__option { padding: 4px 0; }
.lw-toggle-group { display: inline-flex; flex-wrap: wrap; gap: 8px; }
.lw-toggle-group__item { font-weight: 400; }
.lw-toggle-group__item--on { border-color: var(--lw-color-primary); background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); }
.lw-toggle-group__item--on:hover { background: color-mix(in srgb, var(--lw-color-primary-container), var(--lw-color-on-primary-container) var(--lw-state-hover)); }
.lw-toggle-group__item--on:active { background: color-mix(in srgb, var(--lw-color-primary-container), var(--lw-color-on-primary-container) var(--lw-state-pressed)); }
.lw-radio-group { display: grid; gap: 8px; margin: 0; padding: 0; border: 0; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-radio-group__legend { margin-bottom: 4px; font-weight: 500; }
.lw-radio-group__item { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
.lw-radio-group__input { accent-color: var(--lw-color-primary); }
.lw-copy-button--copied { border-color: var(--lw-color-success); color: var(--lw-color-success); }
.lw-info-tooltip {
  display: inline-grid;
  place-items: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: var(--lw-radius-full);
  background: none;
  color: var(--lw-color-on-surface-variant);
  cursor: help;
  vertical-align: middle;
}
.lw-info-tooltip svg { width: 14px; height: 14px; }
.lw-info-tooltip:hover { color: var(--lw-color-on-surface); }
.lw-overflow-text { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Section head. The root is a size container, so it takes its width from its parent. The title
   line and the actions share grid row 1, and the actions centre on the title line. */
.lw-section-head { container: lw-section-head / inline-size; min-width: 0; font: 14px/1.5 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-section-head__layout { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "line actions" "description description"; align-items: center; column-gap: 16px; }
.lw-section-head__line { grid-area: line; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.lw-section-head__title { margin: 0; min-width: 0; font-weight: 500; line-height: 1.25; overflow-wrap: anywhere; }
.lw-section-head__title--h1 { font-size: 28px; }
.lw-section-head__title--h2 { font-size: 20px; }
.lw-section-head__title--h3 { font-size: 16px; }
.lw-section-head__status { display: inline-flex; flex: none; }
.lw-section-head__description { grid-area: description; margin-top: 4px; color: var(--lw-color-on-surface-variant); }
.lw-section-head__actions { grid-area: actions; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
@container lw-section-head (width < 480px) {
  .lw-section-head__layout { grid-template-columns: minmax(0, 1fr); grid-template-areas: "line" "description" "actions"; }
  .lw-section-head__actions { justify-content: flex-start; margin-top: 8px; }
}

/* Content. */
.lw-page-header { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 16px; margin-bottom: 0; font-family: var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-page-header__titles { flex: 1; min-width: 0; }
.lw-page-header__title { margin: 0; font-size: 28px; font-weight: 500; line-height: 34px; }
.lw-page-header__description { margin: 4px 0 0; color: var(--lw-color-on-surface-variant); }
.lw-page-header__actions, .lw-empty-state__actions { display: flex; flex-wrap: wrap; gap: 8px; }
.lw-empty-state { display: grid; justify-items: center; gap: 8px; padding: 32px 16px; text-align: center; font: 14px/1.5 var(--lw-font-sans); color: var(--lw-color-on-surface-variant); }
.lw-empty-state__icon { display: inline-grid; place-items: center; width: 48px; height: 48px; margin-bottom: 4px; border-radius: 50%; background: var(--lw-color-surface-container); color: var(--lw-color-on-surface-variant); }
.lw-empty-state__icon svg { width: 24px; height: 24px; }
.lw-empty-state__title { margin: 0; font-size: 16px; font-weight: 500; color: var(--lw-color-on-surface); }
.lw-empty-state__description { margin: 0; }
.lw-timeline { margin: 0; padding: 0; list-style: none; font: 14px/1.5 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-timeline__item { position: relative; padding: 0 0 16px 24px; border-left: 2px solid var(--lw-color-outline-variant); margin-left: 6px; }
.lw-timeline__marker { position: absolute; left: -7px; top: 4px; width: 12px; height: 12px; border-radius: var(--lw-radius-full); background: var(--lw-color-outline); }
.lw-timeline__item--success .lw-timeline__marker { background: var(--lw-color-success); }
.lw-timeline__item--error .lw-timeline__marker { background: var(--lw-color-danger); }
.lw-timeline__item--info .lw-timeline__marker { background: var(--lw-color-info); }
.lw-timeline__item--warning .lw-timeline__marker { background: var(--lw-color-warning); }
.lw-timeline__time { color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-timeline__title { margin: 0; font-weight: 500; }
.lw-stat-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  grid-template-areas: "label corner icon" "value value icon" "hint hint hint";
  align-content: start;
  gap: 8px 0;
  min-width: 0;
  padding: 20px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-md);
  background: var(--lw-color-surface-container-lowest);
  box-shadow: var(--lw-shadow-card);
  color: var(--lw-color-on-surface);
  font: 14px/1.4 var(--lw-font-sans);
  transition: border-color 150ms ease;
}
.lw-stat-card:hover { border-color: color-mix(in srgb, var(--lw-color-primary) 20%, var(--lw-color-outline-variant)); }
.lw-stat-card__label { grid-area: label; align-self: center; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--lw-color-on-surface-variant); font-size: 14px; font-weight: 500; }
.lw-stat-card__corner { grid-area: corner; display: inline-flex; align-items: center; gap: 8px; margin-left: 12px; color: var(--lw-color-on-surface-variant); }
.lw-stat-card__icon { grid-area: icon; display: inline-grid; margin-left: 12px; place-items: center; width: 40px; height: 40px; border-radius: var(--lw-radius-sm); background: color-mix(in srgb, var(--lw-color-primary) 10%, transparent); color: var(--lw-color-primary); }
.lw-stat-card__icon svg { width: 20px; height: 20px; }
.lw-stat-card__value { grid-area: value; font-size: 24px; font-weight: 700; letter-spacing: -0.01em; line-height: 1.2; font-variant-numeric: tabular-nums; }
.lw-stat-card__hint { grid-area: hint; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-stat-card > .lw-skeleton { grid-area: value; height: 28px; width: 96px; }
.lw-status-badge { display: inline-flex; align-items: center; gap: 6px; font: 500 12px/1 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-status-badge__dot { width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: var(--lw-color-outline); }
.lw-status-badge--success .lw-status-badge__dot { background: var(--lw-color-success); }
.lw-status-badge--warning .lw-status-badge__dot { background: var(--lw-color-warning); }
.lw-status-badge--error .lw-status-badge__dot { background: var(--lw-color-danger); }
.lw-status-badge--info .lw-status-badge__dot { background: var(--lw-color-info); }
.lw-alert {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 12px;
  padding: 12px 16px;
  border: 1px solid color-mix(in srgb, currentColor 15%, transparent);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-primary-container);
  color: var(--lw-color-on-primary-container);
  font: 14px/1.5 var(--lw-font-sans);
}
.lw-alert--info { background: var(--lw-color-info-container); color: var(--lw-color-on-info-container); }
.lw-alert--warning { background: var(--lw-color-warning-container); color: var(--lw-color-on-warning-container); }
.lw-alert--error { background: var(--lw-color-danger-container); color: var(--lw-color-on-danger-container); }
.lw-alert--success { background: var(--lw-color-success-container); color: var(--lw-color-on-success-container); }
.lw-alert--neutral { background: var(--lw-color-surface-container-high); color: var(--lw-color-on-surface); }
.lw-alert__icon { grid-column: 1; grid-row: 1 / span 2; align-self: start; width: 16px; height: 16px; margin-top: 3px; }
.lw-alert__title { grid-column: 2; margin: 0; font-weight: 500; }
.lw-alert__body { grid-column: 2; }
.lw-alert__action { grid-column: 3; grid-row: 1 / span 2; align-self: center; }
.lw-relative-time { font-variant-numeric: tabular-nums; }
.lw-code-panel { margin: 0; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); overflow: hidden; }
.lw-code-panel__header { display: flex; align-items: center; justify-content: space-between; padding: 4px 8px; background: var(--lw-color-surface-container); font: 500 12px/1.4 var(--lw-font-sans); }
.lw-code-panel__code { margin: 0; padding: 12px; overflow: auto; background: var(--lw-color-surface-container-lowest); font: 13px/1.5 var(--lw-font-mono); }

/* Loading placeholders: one per content shape, each at the size of the content it stands for. */
.lw-table-skeleton { pointer-events: none; }
.lw-table-skeleton__cell { height: 44px; vertical-align: middle; }
.lw-table-skeleton__bar { width: 60%; height: 12px; }
.lw-table-skeleton__cell--end .lw-table-skeleton__bar { margin-left: auto; }
.lw-list-skeleton { display: grid; gap: 12px; }
.lw-list-skeleton__row { display: grid; grid-template-columns: minmax(0, 1fr) 72px; grid-template-rows: 21px 6px; row-gap: 6px; column-gap: 16px; align-items: center; }
.lw-list-skeleton__label, .lw-list-skeleton__value { height: 10px; }
.lw-list-skeleton__track { grid-column: 1 / -1; height: 6px; border-radius: var(--lw-radius-full); background: var(--lw-color-surface-container); }
.lw-chart-skeleton { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.lw-chart-skeleton__plot { position: relative; box-sizing: border-box; }
.lw-chart-skeleton__grid, .lw-chart-skeleton__marks { position: absolute; top: 16px; right: 0; bottom: 20px; left: 48px; }
.lw-chart-skeleton__grid { display: flex; flex-direction: column; justify-content: space-between; }
.lw-chart-skeleton__line { position: relative; height: 0; border-top: 1px dashed var(--lw-color-outline-variant); }
.lw-chart-skeleton__grid .lw-chart-skeleton__tick { position: absolute; top: -4px; left: -40px; width: 24px; }
.lw-chart-skeleton__tick { height: 8px; }
.lw-chart-skeleton__marks { display: flex; align-items: flex-end; gap: 3px; width: auto; height: auto; overflow: visible; }
svg.lw-chart-skeleton__marks { width: calc(100% - 48px); height: calc(100% - 36px); }
span.lw-chart-skeleton__ghost { flex: 1; min-width: 0; border-radius: 2px 2px 0 0; background: var(--lw-color-surface-container-high); }
path.lw-chart-skeleton__ghost { stroke: var(--lw-color-surface-container-highest); stroke-width: 2; }
polygon.lw-chart-skeleton__ghost { fill: var(--lw-color-surface-container-high); }
.lw-chart-skeleton--funnel .lw-chart-skeleton__marks, .lw-chart-skeleton--spark .lw-chart-skeleton__marks { top: 0; bottom: 0; left: 0; width: 100%; height: 100%; }
.lw-chart-skeleton__ticks { position: absolute; right: 0; bottom: 0; left: 48px; display: flex; justify-content: space-around; }
.lw-chart-skeleton__ticks .lw-chart-skeleton__tick { width: 36px; }
.lw-chart-skeleton__legend { display: flex; flex-wrap: wrap; gap: 8px 16px; min-height: 18px; align-items: center; }
.lw-chart-skeleton__chip { display: inline-flex; gap: 6px; align-items: center; }
.lw-chart-skeleton__chip .lw-skeleton { width: 52px; height: 9px; }
.lw-chart-skeleton__swatch { width: 10px; height: 10px; border-radius: 2px; background: var(--lw-color-surface-container-high); }
.lw-chart-skeleton--funnel .lw-chart-skeleton__legend { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 4px; }
.lw-chart-skeleton--funnel .lw-chart-skeleton__chip { flex-direction: column; align-items: flex-start; gap: 0; min-height: 67px; justify-content: space-around; }
.lw-chart-skeleton--funnel .lw-chart-skeleton__swatch { display: none; }
.lw-map-skeleton { min-width: 0; }
.lw-map-skeleton__svg { display: block; width: 100%; height: auto; }
.lw-map-skeleton__land { fill: var(--lw-color-surface-container-high); stroke: var(--lw-color-surface-container-lowest); stroke-width: 0.5; }
.lw-block-skeleton { min-width: 0; }
.lw-block-skeleton__block { width: 100%; }
.lw-spinner {
  display: inline-block;
  width: 20px;
  height: 20px;
  border: 2px solid var(--lw-color-outline-variant);
  border-top-color: var(--lw-color-primary);
  border-radius: var(--lw-radius-full);
  animation: lw-spin 0.8s linear infinite;
}
@keyframes lw-spin { to { transform: rotate(360deg); } }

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
.lw-stepper { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 0; padding: 0; list-style: none; font: 14px/1.4 var(--lw-font-sans); color: var(--lw-color-on-surface-variant); }
.lw-stepper__step { display: inline-flex; align-items: center; gap: 8px; }
.lw-stepper__index {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-full);
  font-size: 12px;
}
.lw-stepper__index svg { width: 14px; height: 14px; }
.lw-stepper__step--done .lw-stepper__index { background: var(--lw-color-success-container); color: var(--lw-color-on-success-container); border-color: transparent; }
.lw-stepper__step--current { color: var(--lw-color-on-surface); font-weight: 500; }
.lw-stepper__step--current .lw-stepper__index { background: var(--lw-color-primary); color: var(--lw-color-on-primary); border-color: transparent; }
/* Feedback without motion: the colours of hover and press stay, the transition and the move go. */
@media (prefers-reduced-motion: reduce) {
  .lw-button, .lw-toggle__track, .lw-toast__close, .lw-tabs__tab, .lw-tabs__scroll, .lw-menu__item, .lw-sheet__close,
  .lw-popover__trigger, .lw-menu__trigger, .lw-copy-button, .lw-toggle-group__item, .lw-pager__item { transition: none; }
  .lw-button:active${LIVE}, .lw-popover__trigger:active, .lw-menu__trigger:active, .lw-copy-button:active,
  .lw-toggle-group__item:active, .lw-pager__item:active:not(:disabled) { transform: none; }
}
`;
