import { renderToString } from 'solid-js/web';
import { App } from './App.tsx';

export function render(): string {
  return renderToString(() => <App />);
}
