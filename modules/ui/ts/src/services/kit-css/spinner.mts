// The rules of the spinner.
import type { KitCssPart } from './shared.mts';

export const SPINNER_PART: KitCssPart = {
  name: 'spinner',
  components: ['spinner'],
  contexts: [],
  css: `.lw-spinner {
  box-sizing: border-box;
  display: inline-block;
  flex: none;
  width: 24px;
  height: 24px;
  border: 2px solid var(--lw-color-outline-variant);
  border-top-color: var(--lw-color-primary);
  border-radius: var(--lw-radius-full);
  animation: lw-spin 0.8s linear infinite;
}
.lw-spinner--sm { width: 16px; height: 16px; }
.lw-spinner--lg { width: 40px; height: 40px; border-width: 3px; }
@keyframes lw-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .lw-spinner { animation: none; }
}
`,
};
