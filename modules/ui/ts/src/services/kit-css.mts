// The stylesheet of the Solid and the React kit, in one part per kit module. Each kit module
// imports the CSS file of its part (kit-css/<name>.css), so a bundle holds the rules of the
// modules it uses. KIT_CSS joins every part for a page that injects the whole kit.
import { ACCORDION_PART } from './kit-css/accordion.mts';
import { ALERT_PART } from './kit-css/alert.mts';
import { BACK_BUTTON_PART } from './kit-css/back-button.mts';
import { FULL_SCREEN_PART } from './kit-css/full-screen.mts';
import { APP_LOADER_PART } from './kit-css/app-loader.mts';
import { AVATAR_PART } from './kit-css/avatar.mts';
import { BADGE_PART } from './kit-css/badge.mts';
import { BUTTON_PART } from './kit-css/button.mts';
import { CALENDAR_PART } from './kit-css/calendar.mts';
import { CARD_PART } from './kit-css/card.mts';
import { CHECK_INPUTS_PART } from './kit-css/check-inputs.mts';
import { CHECK_MARK_PART } from './kit-css/check-mark.mts';
import { CHIP_PART } from './kit-css/chip.mts';
import { CHOICE_TILE_PART } from './kit-css/choice-tile.mts';
import { CODE_INPUT_PART } from './kit-css/code-input.mts';
import { CODE_PANEL_PART } from './kit-css/code-panel.mts';
import { COLLAPSIBLE_PART } from './kit-css/collapsible.mts';
import { CONFIRM_PART } from './kit-css/confirm.mts';
import { COPY_BUTTON_PART } from './kit-css/copy-button.mts';
import { COUNT_PART } from './kit-css/count.mts';
import { COUNT_UP_PART } from './kit-css/count-up.mts';
import { COUNTDOWN_PART } from './kit-css/countdown.mts';
import { DATE_INPUT_PART } from './kit-css/date-input.mts';
import { DATE_RANGE_FILTER_PART } from './kit-css/date-range-filter.mts';
import { DESKTOP_FRAME_PART } from './kit-css/desktop-frame.mts';
import { DETAIL_HEAD_PART } from './kit-css/detail-head.mts';
import { DETAIL_LIST_PART } from './kit-css/detail-list.mts';
import { DEVICE_TOGGLE_PART } from './kit-css/device-toggle.mts';
import { DIALOG_PART } from './kit-css/dialog.mts';
import { DIVIDER_PART } from './kit-css/divider.mts';
import { EMPTY_STATE_PART } from './kit-css/empty-state.mts';
import { FIELD_PART } from './kit-css/field.mts';
import { FIT_TEXT_PART } from './kit-css/fit-text.mts';
import { FORM_SECTION_PART } from './kit-css/form-section.mts';
import { GUARDED_PART } from './kit-css/guarded.mts';
import { LIST_GROUP_PART } from './kit-css/list-group.mts';
import { LIST_ROW_PART } from './kit-css/list-row.mts';
import { LIVE_DOT_PART } from './kit-css/live-dot.mts';
import { LIVE_PILL_PART } from './kit-css/live-pill.mts';
import { LOADING_PILL_PART } from './kit-css/loading-pill.mts';
import { MENU_PART } from './kit-css/menu.mts';
import { MULTI_SELECT_PART } from './kit-css/multi-select.mts';
import { NUMBER_FIELD_PART } from './kit-css/number-field.mts';
import { OPTION_ROW_PART } from './kit-css/option-row.mts';
import { PAGE_HEADER_PART } from './kit-css/page-header.mts';
import { PHONE_FRAME_PART } from './kit-css/phone-frame.mts';
import { PICKER_FIELD_PART } from './kit-css/picker-field.mts';
import { PLACEHOLDERS_PART } from './kit-css/placeholders.mts';
import { POPOVER_PART } from './kit-css/popover.mts';
import { PROGRESS_BAR_PART } from './kit-css/progress-bar.mts';
import { QR_PART } from './kit-css/qr.mts';
import { RADIO_GROUP_PART } from './kit-css/radio-group.mts';
import { REASON_PART } from './kit-css/reason.mts';
import { RELATIVE_TIME_PART } from './kit-css/relative-time.mts';
import { SEARCHABLE_SELECT_PART } from './kit-css/searchable-select.mts';
import { SECTION_HEAD_PART } from './kit-css/section-head.mts';
import { SELECT_PART } from './kit-css/select.mts';
import { SEPARATOR_PART } from './kit-css/separator.mts';
import type { KitCssPart } from './kit-css/shared.mts';
import { SHEET_PART } from './kit-css/sheet.mts';
import { SKELETON_PART } from './kit-css/skeleton.mts';
import { SLIDER_PART } from './kit-css/slider.mts';
import { SPINNER_PART } from './kit-css/spinner.mts';
import { STAT_CARD_PART } from './kit-css/stat-card.mts';
import { STATUS_BADGE_PART } from './kit-css/status-badge.mts';
import { STEPPER_PART } from './kit-css/stepper.mts';
import { TABS_PART } from './kit-css/tabs.mts';
import { TAG_CHIP_PART } from './kit-css/tag-chip.mts';
import { TEXT_INPUT_PART } from './kit-css/text-input.mts';
import { TIMELINE_PART } from './kit-css/timeline.mts';
import { TOASTER_PART } from './kit-css/toaster.mts';
import { TOGGLE_GROUP_PART } from './kit-css/toggle-group.mts';
import { TOOLTIP_PART } from './kit-css/tooltip.mts';
import { WAYFINDING_PART } from './kit-css/wayfinding.mts';
import { BOTTOM_NAV_PART } from './kit-css/bottom-nav.mts';
import { TOP_BAR_PART } from './kit-css/top-bar.mts';
import { PAGE_INDICATOR_PART } from './kit-css/page-indicator.mts';
import { SCROLL_ROW_PART } from './kit-css/scroll-row.mts';
import { SCROLL_TO_TOP_PART } from './kit-css/scroll-to-top.mts';
import { IMAGE_PART } from './kit-css/image.mts';
import { CAROUSEL_PART } from './kit-css/carousel.mts';
import { CONTENT_SWAP_PART } from './kit-css/content-swap.mts';

/** The parts of the kit stylesheet, in the order of KIT_CSS. The skeleton loads before the placeholders. */
export const KIT_CSS_PARTS: readonly KitCssPart[] = [
  SKELETON_PART,
  BUTTON_PART,
  TEXT_INPUT_PART,
  SELECT_PART,
  CHECK_INPUTS_PART,
  DIALOG_PART,
  TOASTER_PART,
  TOOLTIP_PART,
  SHEET_PART,
  POPOVER_PART,
  REASON_PART,
  CONFIRM_PART,
  TABS_PART,
  MENU_PART,
  BADGE_PART,
  COUNT_PART,
  AVATAR_PART,
  CARD_PART,
  PAGE_HEADER_PART,
  EMPTY_STATE_PART,
  TIMELINE_PART,
  STAT_CARD_PART,
  STATUS_BADGE_PART,
  ALERT_PART,
  RELATIVE_TIME_PART,
  CODE_PANEL_PART,
  SPINNER_PART,
  PLACEHOLDERS_PART,
  FIELD_PART,
  SEARCHABLE_SELECT_PART,
  MULTI_SELECT_PART,
  TOGGLE_GROUP_PART,
  RADIO_GROUP_PART,
  CODE_INPUT_PART,
  COPY_BUTTON_PART,
  WAYFINDING_PART,
  STEPPER_PART,
  SECTION_HEAD_PART,
  QR_PART,
  GUARDED_PART,
  COLLAPSIBLE_PART,
  PROGRESS_BAR_PART,
  LOADING_PILL_PART,
  LIVE_DOT_PART,
  LIVE_PILL_PART,
  NUMBER_FIELD_PART,
  FORM_SECTION_PART,
  TAG_CHIP_PART,
  DETAIL_LIST_PART,
  DETAIL_HEAD_PART,
  LIST_GROUP_PART,
  SEPARATOR_PART,
  COUNT_UP_PART,
  PHONE_FRAME_PART,
  DESKTOP_FRAME_PART,
  DEVICE_TOGGLE_PART,
  CALENDAR_PART,
  DATE_INPUT_PART,
  DATE_RANGE_FILTER_PART,
  CHIP_PART,
  CHOICE_TILE_PART,
  OPTION_ROW_PART,
  SLIDER_PART,
  PICKER_FIELD_PART,
  APP_LOADER_PART,
  COUNTDOWN_PART,
  CHECK_MARK_PART,
  FIT_TEXT_PART,
  DIVIDER_PART,
  LIST_ROW_PART,
  ACCORDION_PART,
  BOTTOM_NAV_PART,
  TOP_BAR_PART,
  PAGE_INDICATOR_PART,
  SCROLL_ROW_PART,
  SCROLL_TO_TOP_PART,
  IMAGE_PART,
  CAROUSEL_PART,
  CONTENT_SWAP_PART,
  FULL_SCREEN_PART,
  BACK_BUTTON_PART,
];

/** The kit stylesheet as one string: every part, in no cascade layer. `lw theme build` writes it to `css/kit.css` in the kit layer. */
export const KIT_CSS = `/* Kit components: @launchwrighthq/ui/solid and @launchwrighthq/ui/react. */
${KIT_CSS_PARTS.map((part) => part.css).join('\n')}`;
