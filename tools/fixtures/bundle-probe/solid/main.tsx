/** @jsxImportSource solid-js */
// A Solid page with one kit component.
import { Button } from '@launchwrighthq/ui/solid';
import { render } from 'solid-js/web';

const root = document.getElementById('root');
if (root !== null) render(() => <Button>Save</Button>, root);
