// The rules of the list row.
import { FOCUS_RING, HIT, type KitCssPart, layer } from './shared.mts';
import { PACE } from './touch.mts';

const LIVE_MAIN = '.lw-list-row__main--live:not(:disabled, [aria-disabled="true"])';

export const LIST_ROW_PART: KitCssPart = {
  name: 'list-row',
  components: ['list-row'],
  contexts: [],
  css: `.lw-list-row { box-sizing: border-box; display: flex; align-items: center; gap: 4px; width: 100%; min-width: 0; font: 14px/20px var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-list-row__main {
  box-sizing: border-box;
  display: flex;
  flex: 1;
  align-items: center;
  gap: 12px;
  min-width: 0;
  min-height: max(56px, ${HIT});
  padding: 8px 12px;
  border: 0;
  border-radius: var(--lw-radius-md);
  background: none;
  color: inherit;
  font: inherit;
  text-align: start;
  text-decoration: none;
  transition: background-color ${PACE};
}
.lw-list-row__main--live { cursor: pointer; }
${LIVE_MAIN}:hover { background: ${layer('hover')}; }
${LIVE_MAIN}:active { background: ${layer('pressed')}; }
.lw-list-row__main:focus-visible ${FOCUS_RING}
.lw-list-row__main:is(:disabled, [aria-disabled="true"]) { cursor: not-allowed; opacity: 0.5; }
.lw-list-row__lead { display: inline-flex; flex: none; align-items: center; justify-content: center; color: var(--lw-color-on-surface-variant); }
.lw-list-row__lead > svg { width: 20px; height: 20px; }
.lw-list-row__copy { display: grid; flex: 1; min-width: 0; gap: 2px; }
.lw-list-row__title { min-width: 0; overflow-wrap: anywhere; font-weight: 500; }
.lw-list-row__description { min-width: 0; overflow-wrap: anywhere; color: var(--lw-color-on-surface-variant); font-size: 12px; line-height: 18px; }
.lw-list-row__end { display: inline-flex; flex: none; align-items: center; justify-content: flex-end; gap: 8px; max-width: 50%; color: var(--lw-color-on-surface-variant); font-variant-numeric: tabular-nums; }
.lw-list-row__chevron { flex: none; width: 16px; height: 16px; color: var(--lw-color-on-surface-variant); }
/* The CSS build of an app can turn :dir() into a list of languages, so the rule reads the attribute. */
[dir="rtl"] .lw-list-row__chevron { transform: scaleX(-1); }
.lw-list-row__action { display: inline-flex; flex: none; align-items: center; padding-inline-end: 12px; }
@media (prefers-reduced-motion: reduce) {
  .lw-list-row__main { transition: none; }
}
`,
};
