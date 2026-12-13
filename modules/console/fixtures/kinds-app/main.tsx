// A console app of the console kind `member`: page discovery takes only the page files of the
// folders that the allow list gives the kind.
import { pages } from 'virtual:lw-console-pages';
import { createRoot } from 'react-dom/client';
import { ConsoleApp } from '../../ts/src/react/index.mts';

const root = document.getElementById('root');
if (root) createRoot(root).render(<ConsoleApp kind="member" pages={pages} />);
