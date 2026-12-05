import { hydrate, render } from 'solid-js/web';
import { App } from './App.tsx';

const root = document.getElementById('app') as HTMLElement;
if (root.firstElementChild) hydrate(() => <App />, root);
else render(() => <App />, root);
