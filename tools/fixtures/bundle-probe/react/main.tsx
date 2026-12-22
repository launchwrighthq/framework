/** @jsxImportSource react */
// A React page with one kit component.
import { Button } from '@launchwrighthq/ui/react';
import { createRoot } from 'react-dom/client';

const root = document.getElementById('root');
if (root !== null) createRoot(root).render(<Button>Save</Button>);
