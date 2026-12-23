// The stories of the dashboard board and the parts of a page, in the order of the Kit section.
import type { Story } from '@launchwrighthq/ui/stories';
import { consolePageHeaderStories } from './console-page-header.stories.tsx';
import { consoleSignInStories } from './console-sign-in.stories.tsx';
import { headerItemsStories } from './header-items.stories.tsx';
import { iconStories } from './icon.stories.tsx';
import { jsonReviewStories } from './json-review.stories.tsx';
import { linkStories } from './link.stories.tsx';
import { loadFailureStories } from './load-failure.stories.tsx';
import { phonePreviewStories } from './phone-preview.stories.tsx';
import { shellNoticesStories } from './shell-notices.stories.tsx';
import { sidebarStories } from './sidebar.stories.tsx';
import { widgetBoardStories } from './widget-board.stories.tsx';
import { widgetFrameStories } from './widget-frame.stories.tsx';

export const pageStories: readonly Story[] = [
  ...widgetBoardStories,
  ...widgetFrameStories,
  ...sidebarStories,
  ...headerItemsStories,
  ...consolePageHeaderStories,
  ...linkStories,
  ...loadFailureStories,
  ...shellNoticesStories,
  ...iconStories,
  ...phonePreviewStories,
  ...jsonReviewStories,
  ...consoleSignInStories,
];
