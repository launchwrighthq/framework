// The stories of the UI elements pages: the React stories of `ui`, then the console parts. The
// example adapter loads this file through Vite in Node, and the demo entry loads it in the browser,
// so both read one list.
import { stories as kitStories } from '@launchwrighthq/ui/react/stories';
import type { Story } from '@launchwrighthq/ui/stories';
import { stories as consoleStories } from './stories/index.mts';

export const stories: readonly Story[] = [...kitStories, ...consoleStories];
