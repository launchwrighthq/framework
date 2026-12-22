// The rules of the confirm and the alert dialog. The dialog box itself is in the dialog part.
import { FOCUS_RING, type KitCssPart } from './shared.mts';

export const CONFIRM_PART: KitCssPart = {
  name: 'confirm',
  components: ['confirm'],
  contexts: [],
  css: `.lw-confirm { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
/* The footer of the dialog brings its own space, so it takes back part of the grid gap. */
.lw-confirm__actions { margin-top: -8px; }
.lw-confirm__list {
  display: grid;
  grid-template-columns: fit-content(60%) minmax(0, 1fr);
  column-gap: 24px;
  box-sizing: border-box;
  max-height: 180px;
  margin: 0;
  padding: 0;
  overflow: auto;
  list-style: none;
  border: 1px solid var(--lw-color-outline-variant);
  border-radius: var(--lw-radius-sm);
  background: var(--lw-color-surface-container-lowest);
}
.lw-confirm__row { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; box-sizing: border-box; height: 40px; padding: 0 12px; }
.lw-confirm__row + .lw-confirm__row { border-top: 1px solid var(--lw-color-outline-variant); }
.lw-confirm__name, .lw-confirm__item { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-confirm__name { font-weight: 500; }
.lw-confirm__name:only-child { grid-column: 1 / -1; }
.lw-confirm__item { color: var(--lw-color-on-surface-variant); }
.lw-confirm__list:focus-visible ${FOCUS_RING}
`,
};
