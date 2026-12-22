// The rules of the content module: page header, empty state, timeline, stat card, status badge,
// alert, relative time, code panel and spinner.
import type { KitCssPart } from './shared.mts';

export const CONTENT_PART: KitCssPart = {
  name: 'content',
  components: ['page-header', 'empty-state', 'timeline', 'stat-card', 'status-badge', 'alert', 'relative-time', 'code-panel', 'spinner'],
  contexts: ['skeleton'],
  css: `.lw-page-header { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 16px; margin-bottom: 0; font-family: var(--lw-font-sans); color: var(--lw-color-on-surface); }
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
@media (prefers-reduced-motion: reduce) {
  .lw-spinner { animation: none; }
}
`,
};
