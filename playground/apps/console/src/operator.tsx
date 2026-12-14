// The operator console: the module shell and generic pages, plus the product pages.
import { ConsoleApp, createConsoleSignInClient } from '@launchwrighthq/console/react';
import { createRoot } from 'react-dom/client';
import { consoleAudienceCards, consolePages, consoleUserTabs, consoleWidgets } from './console.tsx';

export async function renderOperatorConsole(root: HTMLElement): Promise<void> {
  const pages = await consolePages();
  // The auth routes of the playground move to `/account/auth` (config `auth.routes.prefix`).
  const signIn = { client: createConsoleSignInClient({ baseUrl: '/account/auth' }) };
  createRoot(root).render(<ConsoleApp pages={pages} userTabs={consoleUserTabs} audienceCards={consoleAudienceCards} brand="Playground" signIn={signIn} widgets={consoleWidgets} />);
}
