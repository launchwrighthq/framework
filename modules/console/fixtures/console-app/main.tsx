// A console app built from the real page tree. The bundle guard test builds it twice: as the
// platform console and as the tenant console.
import { createRoot } from 'react-dom/client';
import { ConsoleApp, genericPages } from '../../ts/src/react/index.mts';

void genericPages().then((pages) => {
  const root = document.getElementById('root');
  if (root) createRoot(root).render(<ConsoleApp pages={pages} />);
});
