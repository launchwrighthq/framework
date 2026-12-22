// The console app of the example project: the console shell with one project page.
import '@launchwrighthq/theme-default/theme.css';
import { ConsoleApp } from '@launchwrighthq/console/react';
import { createRoot } from 'react-dom/client';
import * as notes from './pages/notes.page.tsx';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
createRoot(root).render(<ConsoleApp pages={[{ page: notes }]} brand="Acme" />);
