// @launchwrighthq/ui/react/stories: the stories of every React kit component, in the order of the
// Kit section groups.
import type { Story } from '../../../stories/index.mts';
import { accordionStories } from './accordion.stories.tsx';
import { alertStories } from './alert.stories.tsx';
import { appLoaderStories } from './app-loader.stories.tsx';
import { avatarStories } from './avatar.stories.tsx';
import { badgeStories } from './badge.stories.tsx';
import { buttonStories } from './button.stories.tsx';
import { calendarStories } from './calendar.stories.tsx';
import { cardStories } from './card.stories.tsx';
import { checkInputsStories } from './check-inputs.stories.tsx';
import { checkMarkStories } from './check-mark.stories.tsx';
import { chipStories } from './chip.stories.tsx';
import { choiceTileStories } from './choice-tile.stories.tsx';
import { codeInputStories } from './code-input.stories.tsx';
import { codePanelStories } from './code-panel.stories.tsx';
import { collapsibleStories } from './collapsible.stories.tsx';
import { confirmStories } from './confirm.stories.tsx';
import { copyButtonStories } from './copy-button.stories.tsx';
import { countStories } from './count.stories.tsx';
import { countUpStories } from './count-up.stories.tsx';
import { countdownStories } from './countdown.stories.tsx';
import { dateInputStories } from './date-input.stories.tsx';
import { dateRangeFilterStories } from './date-range-filter.stories.tsx';
import { desktopFrameStories } from './desktop-frame.stories.tsx';
import { detailHeadStories } from './detail-head.stories.tsx';
import { detailListStories } from './detail-list.stories.tsx';
import { deviceToggleStories } from './device-toggle.stories.tsx';
import { dialogStories } from './dialog.stories.tsx';
import { dividerStories } from './divider.stories.tsx';
import { emptyStateStories } from './empty-state.stories.tsx';
import { fieldStories } from './field.stories.tsx';
import { fitTextStories } from './fit-text.stories.tsx';
import { formSectionStories } from './form-section.stories.tsx';
import { guardedStories } from './guarded.stories.tsx';
import { listGroupStories } from './list-group.stories.tsx';
import { listRowStories } from './list-row.stories.tsx';
import { livePillStories } from './live-pill.stories.tsx';
import { loadingPillStories } from './loading-pill.stories.tsx';
import { menuStories } from './menu.stories.tsx';
import { multiSelectStories } from './multi-select.stories.tsx';
import { numberFieldStories } from './number-field.stories.tsx';
import { optionRowStories } from './option-row.stories.tsx';
import { pageHeaderStories } from './page-header.stories.tsx';
import { phoneFrameStories } from './phone-frame.stories.tsx';
import { pickerFieldStories } from './picker-field.stories.tsx';
import { placeholderStories } from './placeholders.stories.tsx';
import { popoverStories } from './popover.stories.tsx';
import { progressBarStories } from './progress-bar.stories.tsx';
import { qrStories } from './qr.stories.tsx';
import { radioGroupStories } from './radio-group.stories.tsx';
import { reasonStories } from './reason.stories.tsx';
import { relativeTimeStories } from './relative-time.stories.tsx';
import { searchableSelectStories } from './searchable-select.stories.tsx';
import { sectionHeadStories } from './section-head.stories.tsx';
import { selectStories } from './select.stories.tsx';
import { separatorStories } from './separator.stories.tsx';
import { sheetStories } from './sheet.stories.tsx';
import { skeletonStories } from './skeleton.stories.tsx';
import { sliderStories } from './slider.stories.tsx';
import { spinnerStories } from './spinner.stories.tsx';
import { statCardStories } from './stat-card.stories.tsx';
import { statusBadgeStories } from './status-badge.stories.tsx';
import { stepperStories } from './stepper.stories.tsx';
import { tabsStories } from './tabs.stories.tsx';
import { tagChipStories } from './tag-chip.stories.tsx';
import { textInputStories } from './text-input.stories.tsx';
import { timelineStories } from './timeline.stories.tsx';
import { toasterStories } from './toaster.stories.tsx';
import { toggleGroupStories } from './toggle-group.stories.tsx';
import { tooltipStories } from './tooltip.stories.tsx';
import { wayfindingStories } from './wayfinding.stories.tsx';
import { bottomNavStories } from './bottom-nav.stories.tsx';
import { topBarStories } from './top-bar.stories.tsx';
import { pageIndicatorStories } from './page-indicator.stories.tsx';
import { scrollRowStories } from './scroll-row.stories.tsx';
import { scrollToTopStories } from './scroll-to-top.stories.tsx';
import { carouselStories } from './carousel.stories.tsx';
import { imageStories } from './image.stories.tsx';
import { contentSwapStories } from './content-swap.stories.tsx';
import { fullScreenStories } from './full-screen.stories.tsx';
import { backButtonStories } from './back-button.stories.tsx';

export { type Controlled, useControlled, useOverlay, usePanelState } from './panel.mts';

export const stories: Story[] = [
  ...buttonStories,
  ...checkInputsStories,
  ...selectStories,
  ...textInputStories,
  ...codeInputStories,
  ...copyButtonStories,
  ...fieldStories,
  ...multiSelectStories,
  ...radioGroupStories,
  ...searchableSelectStories,
  ...toggleGroupStories,
  ...numberFieldStories,
  ...formSectionStories,
  ...calendarStories,
  ...dateInputStories,
  ...dateRangeFilterStories,
  ...dialogStories,
  ...sheetStories,
  ...popoverStories,
  ...tooltipStories,
  ...reasonStories,
  ...toasterStories,
  ...confirmStories,
  ...guardedStories,
  ...avatarStories,
  ...badgeStories,
  ...countStories,
  ...cardStories,
  ...skeletonStories,
  ...sectionHeadStories,
  ...alertStories,
  ...codePanelStories,
  ...emptyStateStories,
  ...pageHeaderStories,
  ...relativeTimeStories,
  ...spinnerStories,
  ...statCardStories,
  ...statusBadgeStories,
  ...timelineStories,
  ...qrStories,
  ...menuStories,
  ...tabsStories,
  ...wayfindingStories,
  ...stepperStories,
  ...placeholderStories,
  ...collapsibleStories,
  ...progressBarStories,
  ...loadingPillStories,
  ...livePillStories,
  ...tagChipStories,
  ...detailListStories,
  ...detailHeadStories,
  ...listGroupStories,
  ...separatorStories,
  ...countUpStories,
  ...phoneFrameStories,
  ...desktopFrameStories,
  ...deviceToggleStories,
  ...chipStories,
  ...choiceTileStories,
  ...optionRowStories,
  ...sliderStories,
  ...pickerFieldStories,
  ...appLoaderStories,
  ...countdownStories,
  ...checkMarkStories,
  ...fitTextStories,
  ...dividerStories,
  ...listRowStories,
  ...accordionStories,
  ...bottomNavStories,
  ...topBarStories,
  ...pageIndicatorStories,
  ...scrollRowStories,
  ...scrollToTopStories,
  ...carouselStories,
  ...imageStories,
  ...contentSwapStories,
  ...fullScreenStories,
  ...backButtonStories,
].map((story) => ({ ...story, from: story.from ?? '@launchwrighthq/ui/react' }));
