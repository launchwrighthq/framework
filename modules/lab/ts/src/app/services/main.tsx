import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createLabApi } from './api.mts';
import { LabApp } from './shell/LabApp.tsx';
import { readLabToken } from './token.mts';

const root = document.getElementById('root');
if (!root) throw new LaunchwrightError('lab.app.root', 'The Lab page has no #root element. Serve app/services/index.html.');

const api = createLabApi({ fetch: (url, init) => fetch(url, init), token: readLabToken(document) });
createRoot(root).render(
  <StrictMode>
    <LabApp api={api} />
  </StrictMode>,
);
