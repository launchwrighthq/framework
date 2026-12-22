// The rules of the section head module.
import type { KitCssPart } from './shared.mts';

export const SECTION_HEAD_PART: KitCssPart = {
  name: 'section-head',
  components: ['section-head'],
  contexts: ['count'],
  css: `/* Section head. The root is a size container, so it takes its width from its parent. The title
   line and the actions share grid row 1, and the actions centre on the title line. */
.lw-section-head { container: lw-section-head / inline-size; min-width: 0; font: 14px/1.5 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-section-head__layout { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "line actions" "description description"; align-items: center; column-gap: 16px; }
.lw-section-head__line { grid-area: line; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
/* A count stays beside its title: a long title breaks into lines, and the count takes none of its own. */
.lw-section-head__line:has(> .lw-section-head__status > .lw-count) { flex-wrap: nowrap; }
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
`,
};
