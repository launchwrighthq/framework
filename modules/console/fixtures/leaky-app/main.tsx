// A tenant console that imports a platform-only page by mistake. Its build must fail.
import { createRoot } from 'react-dom/client';
import * as settings from '../../ts/src/console/platform/settings.page.tsx';
import { ConsoleApp, genericPages } from '../../ts/src/react/index.mts';

void genericPages().then((pages) => {
  const root = document.getElementById('root');
  if (root) createRoot(root).render(<ConsoleApp tenant pages={[...pages, { module: 'config', page: settings }]} />);
});
