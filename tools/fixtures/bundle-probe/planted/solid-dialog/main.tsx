/** @jsxImportSource solid-js */
// A Solid page that also loads the dialogs, which the guard refuses.
import { Button, Dialog } from '@launchwrighthq/ui/solid';
import { render } from 'solid-js/web';

const root = document.getElementById('root');
if (root !== null) render(() => <><Button>Save</Button><Dialog open title="Planted" onClose={() => undefined}>text</Dialog></>, root);
