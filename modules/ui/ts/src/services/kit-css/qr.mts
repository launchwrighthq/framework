// The rules of the QR code module.
import type { KitCssPart } from './shared.mts';

export const QR_PART: KitCssPart = {
  name: 'qr',
  components: ['qr'],
  contexts: [],
  css: `.lw-qr { display: block; max-width: 100%; height: auto; border-radius: var(--lw-radius-sm); }
`,
};
