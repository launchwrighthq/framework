// The stylesheet of the Solid and the React kit, in one part per kit module. Each kit module
// imports the CSS file of its part (kit-css/<name>.css), so a bundle holds the rules of the
// modules it uses. KIT_CSS joins every part for a page that injects the whole kit.
import { CALENDAR_PART } from './kit-css/calendar.mts';
import { CONTENT_PART } from './kit-css/content.mts';
import { CONTROLS_PART } from './kit-css/controls.mts';
import { DATE_INPUT_PART } from './kit-css/date-input.mts';
import { DATE_RANGE_FILTER_PART } from './kit-css/date-range-filter.mts';
import { DIALOGS_PART } from './kit-css/dialogs.mts';
import { DISPLAY_PART } from './kit-css/display.mts';
import { INPUTS_PART } from './kit-css/inputs.mts';
import { NAVIGATION_PART } from './kit-css/navigation.mts';
import { OVERLAYS_PART } from './kit-css/overlays.mts';
import { PLACEHOLDERS_PART } from './kit-css/placeholders.mts';
import { QR_PART } from './kit-css/qr.mts';
import { SECTION_HEAD_PART } from './kit-css/section-head.mts';
import type { KitCssPart } from './kit-css/shared.mts';
import { SKELETON_PART } from './kit-css/skeleton.mts';
import { WAYFINDING_PART } from './kit-css/wayfinding.mts';

/** The parts of the kit stylesheet, in the order of KIT_CSS. The skeleton loads before the placeholders. */
export const KIT_CSS_PARTS: readonly KitCssPart[] = [
  SKELETON_PART,
  CONTROLS_PART,
  OVERLAYS_PART,
  DIALOGS_PART,
  NAVIGATION_PART,
  DISPLAY_PART,
  CONTENT_PART,
  PLACEHOLDERS_PART,
  INPUTS_PART,
  WAYFINDING_PART,
  SECTION_HEAD_PART,
  QR_PART,
  CALENDAR_PART,
  DATE_INPUT_PART,
  DATE_RANGE_FILTER_PART,
];

/** The kit stylesheet: every part, unlayered. `lw theme build` writes it after the theme variables. */
export const KIT_CSS = `/* Kit components: @launchwrighthq/ui/solid and @launchwrighthq/ui/react. */
${KIT_CSS_PARTS.map((part) => part.css).join('\n')}`;
