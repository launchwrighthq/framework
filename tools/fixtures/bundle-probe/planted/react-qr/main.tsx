/** @jsxImportSource react */
// A React page that also draws a QR code, which the guard refuses.
import { Button } from '@launchwrighthq/ui/react';
import { QrCode } from '@launchwrighthq/ui/react/qr';
import { createRoot } from 'react-dom/client';

const root = document.getElementById('root');
if (root !== null) createRoot(root).render(<><Button>Save</Button><QrCode value="planted" label="Planted" /></>);
