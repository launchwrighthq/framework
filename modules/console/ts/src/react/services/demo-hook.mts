// The hook of the demo console. `demoEntry` is null in every build, so no bundle holds demo code.
// The `consoleDemo` plugin of `@launchwrighthq/console/vite` replaces this file in a demo build
// with an import of `demo-entry.tsx`. Keep `DEMO_HOOK`: the plugin finds the file by it.
import type { ComponentType } from 'react';
import type { ConsoleAppProps } from './app.tsx';

export const DEMO_HOOK = 'lw-console-demo-hook';

export interface DemoEntryProps {
  app: ConsoleAppProps;
  /** The console with no demo switch, which the demo renders with its own props. */
  root: ComponentType<ConsoleAppProps>;
}

export const demoEntry: (() => Promise<{ default: ComponentType<DemoEntryProps> }>) | null = null;
