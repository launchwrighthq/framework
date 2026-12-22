/** @jsxImportSource react */
// A React console with one page that renders one kit component.
import { ConsoleApp, consolePage, type PageEntry } from '@launchwrighthq/console/react';
import { Button } from '@launchwrighthq/ui/react';
import { createRoot } from 'react-dom/client';

const pages: PageEntry[] = [{ page: { meta: consolePage({ path: '/', permission: null }), default: () => <Button>Save</Button> } }];
const root = document.getElementById('root');
if (root !== null) createRoot(root).render(<ConsoleApp pages={pages} />);
