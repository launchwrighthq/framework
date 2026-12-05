import './style.css';
import { greet } from './greet.js';

/* Static import: part of the first document. */
document.querySelector('#app').textContent = greet('lw-fixture-entry');

/* Dynamic import: a lazy chunk that is not in the document. */
document.addEventListener('click', () => {
  import('./lazy.js').then((m) => m.run());
});
