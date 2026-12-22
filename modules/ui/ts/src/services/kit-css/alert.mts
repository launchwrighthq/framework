// The rules of the alert.
import type { KitCssPart } from './shared.mts';

export const ALERT_PART: KitCssPart = {
  name: 'alert',
  components: ['alert'],
  contexts: ['button'],
  css: `.lw-alert {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  align-content: start;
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
.lw-alert__icon > svg { display: block; width: 16px; height: 16px; }
.lw-alert__title { grid-column: 2; margin: 0; font-weight: 500; }
.lw-alert__body { grid-column: 2; }
.lw-alert__action { grid-column: 3; grid-row: 1 / span 2; align-self: center; }
/* The solid tone of an outage: one line on the danger fill. The text wraps under its own start. */
.lw-alert--critical { box-sizing: border-box; align-content: center; min-height: 52px; padding: 9px 11px 9px 15px; border-color: transparent; background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-alert__text { grid-column: 2; min-width: 0; padding-block: 5px; }
.lw-alert__text > .lw-alert__title, .lw-alert__text > .lw-alert__body { display: inline; }
.lw-alert__text > .lw-alert__title { font-weight: 600; }
.lw-alert__text > .lw-alert__title + .lw-alert__body { margin-left: 8px; }
.lw-alert--critical > .lw-alert__icon { margin-top: 8px; }
.lw-alert--critical > .lw-alert__icon, .lw-alert--critical > .lw-alert__action { grid-row: 1; }
.lw-alert--critical a { color: inherit; }
.lw-alert--critical .lw-button { border-color: currentColor; background: transparent; color: inherit; box-shadow: none; }
.lw-alert--critical .lw-button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
.lw-alert--critical .lw-button:active { background: color-mix(in srgb, currentColor 20%, transparent); }
/* The primary ring does not show on the danger fill. */
.lw-alert--critical :focus-visible { outline: 2px solid currentColor; outline-offset: 2px; box-shadow: none; }
`,
};
