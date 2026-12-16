// A console app for the example route tests: the generic pages in a wrapper element, rendered after
// an await, as a project entry does. It sits in the package, so its bare imports resolve.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ConsoleApp, genericPages } from '../../../src/react/index.mts';

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
const pages = await genericPages();
createRoot(root).render(
  <StrictMode>
    <ConsoleApp pages={pages} />
  </StrictMode>,
);
