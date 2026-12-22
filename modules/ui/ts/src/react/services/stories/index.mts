// @launchwrighthq/ui/react/stories: the stories of every React kit component, in the order of the
// Kit section groups.
import type { Story } from '../../../stories/index.mts';
import { calendarStories } from './calendar.stories.tsx';
import { contentStories } from './content.stories.tsx';
import { controlStories } from './controls.stories.tsx';
import { dateInputStories } from './date-input.stories.tsx';
import { dateRangeFilterStories } from './date-range-filter.stories.tsx';
import { dialogStories } from './dialogs.stories.tsx';
import { displayStories } from './display.stories.tsx';
import { inputStories } from './inputs.stories.tsx';
import { navigationStories } from './navigation.stories.tsx';
import { overlayStories } from './overlays.stories.tsx';
import { placeholderStories } from './placeholders.stories.tsx';
import { qrStories } from './qr.stories.tsx';
import { sectionHeadStories } from './section-head.stories.tsx';
import { wayfindingStories } from './wayfinding.stories.tsx';

export const stories: Story[] = [
  ...controlStories,
  ...inputStories,
  ...calendarStories,
  ...dateInputStories,
  ...dateRangeFilterStories,
  ...overlayStories,
  ...dialogStories,
  ...displayStories,
  ...sectionHeadStories,
  ...contentStories,
  ...qrStories,
  ...navigationStories,
  ...wayfindingStories,
  ...placeholderStories,
].map((story) => ({ ...story, from: story.from ?? '@launchwrighthq/ui/react' }));
