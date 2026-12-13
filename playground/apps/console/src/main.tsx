// The React console: the module shell and generic pages, plus the product pages.
import '@launchwrighthq/theme-default/theme.css';
import { CONSOLE_CSS, ConsoleApp, createConsoleSignInClient } from '@launchwrighthq/console/react';
import { createRoot } from 'react-dom/client';
import { consoleAudienceCards, consolePages, consoleUserTabs, consoleWidgets } from './console.tsx';

document.head.append(Object.assign(document.createElement('style'), { textContent: CONSOLE_CSS }));
const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
const pages = await consolePages();
// The auth routes of the playground move to `/account/auth` (config `auth.routes.prefix`).
const signIn = { client: createConsoleSignInClient({ baseUrl: '/account/auth' }) };
createRoot(root).render(<ConsoleApp pages={pages} userTabs={consoleUserTabs} audienceCards={consoleAudienceCards} brand="Playground" signIn={signIn} widgets={consoleWidgets} />);
