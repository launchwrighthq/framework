// A console app whose project pages come from page discovery: no file lists them.
import { pages } from 'virtual:lw-console-pages';
import { createRoot } from 'react-dom/client';
import { ConsoleApp } from '../../ts/src/react/index.mts';

const root = document.getElementById('root');
if (root) createRoot(root).render(<ConsoleApp pages={pages} />);
