// The lazy chunk of a demo build. The `consoleDemo` plugin of `@launchwrighthq/console/vite` loads it
// through `demo-hook.mts` and defines `__LW_CONSOLE_DEMO_DATA__`: the base path and the fixtures.
import type { ReactNode } from 'react';
import { DemoConsole, type DemoData } from './demo.tsx';
import type { DemoEntryProps } from './demo-hook.mts';
import { stories } from './demo-stories.mts';

declare const __LW_CONSOLE_DEMO_DATA__: DemoData;

export default function DemoEntry({ app, root }: DemoEntryProps): ReactNode {
  return <DemoConsole app={app} root={root} data={__LW_CONSOLE_DEMO_DATA__} stories={stories} />;
}
