// The React console. One app gives two bundles: the operator console, and the partner console of
// `lw console build --kind partner`, which defines `__LW_CONSOLE_KIND__`. Each kind loads its own
// entry, so the bundle of one kind holds no page of the other.
import '@launchwrighthq/theme-default/theme.css';
import { CONSOLE_CSS } from '@launchwrighthq/console/react';

declare const __LW_CONSOLE_KIND__: string | undefined;

document.head.append(Object.assign(document.createElement('style'), { textContent: CONSOLE_CSS }));
const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
const kind = typeof __LW_CONSOLE_KIND__ === 'string' ? __LW_CONSOLE_KIND__ : 'operator';
// No top-level await: the build puts this entry in the core chunk, which the kind chunk imports,
// so an await here waits on a chunk that waits on this one, and the page stays blank.
void (kind === 'partner' ? import('./partner.tsx').then((m) => m.renderPartnerConsole(root)) : import('./operator.tsx').then((m) => m.renderOperatorConsole(root)));
