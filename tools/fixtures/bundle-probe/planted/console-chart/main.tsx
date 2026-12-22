/** @jsxImportSource react */
// A React console whose page also draws a chart, which the guard refuses.
import { ConsoleApp, consolePage, type PageEntry } from '@launchwrighthq/console/react';
import { StackedBars } from '@launchwrighthq/console/react/charts';
import { Button } from '@launchwrighthq/ui/react';
import { createRoot } from 'react-dom/client';

const pages: PageEntry[] = [{ page: { meta: consolePage({ path: '/', permission: null }), default: () => <><Button>Save</Button><StackedBars label="Planted" rows={[]} series={[]} /></> } }];
const root = document.getElementById('root');
if (root !== null) createRoot(root).render(<ConsoleApp pages={pages} />);
