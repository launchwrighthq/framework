// The rules of the check mark.
import type { KitCssPart } from './shared.mts';

export const CHECK_MARK_PART: KitCssPart = {
  name: 'check-mark',
  components: ['check-mark'],
  contexts: [],
  css: `.lw-check-mark { display: inline-grid; flex: none; place-items: center; width: 20px; height: 20px; border-radius: var(--lw-radius-full); background: var(--lw-color-success); color: var(--lw-color-on-success); }
.lw-check-mark--muted { background: var(--lw-color-surface-container-highest); color: var(--lw-color-on-surface-variant); }
.lw-check-mark--sm { width: 16px; height: 16px; }
.lw-check-mark--lg { width: 56px; height: 56px; }
.lw-check-mark svg { width: 64%; height: 64%; }
/* A forced palette drops the fill, so an edge shows the disc there. */
@media (forced-colors: active) {
  .lw-check-mark { box-sizing: border-box; border: 1px solid; }
}
`,
};
