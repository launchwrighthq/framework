/** @jsxImportSource solid-js */
import { defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { QrCode } from '../qr.tsx';

export const qrStories: Story[] = [
  defineStory({
    id: 'qr-code',
    title: 'QR Code',
    name: 'QrCode',
    group: 'Content',
    component: QrCode,
    from: '@launchwrighthq/ui/solid/qr',
    about: 'A QR code as one SVG image. It draws dark modules on a white square in both colour modes, as a scanner needs.',
    controls: {
      value: text('https://example.com/invoices/42', { about: 'The text that the code holds, for example a link.' }),
      label: text('Link to invoice 42', { about: 'The accessible name of the image.' }),
      size: number(192, { min: 64, max: 512, step: 8, about: 'The side in CSS pixels.' }),
      level: select(['L', 'M', 'Q', 'H'], 'M', { type: 'QrLevel', about: 'The error correction level. H survives the most damage and gives the most modules.' }),
    },
    presets: {
      small: { size: 96 },
      'high correction': { level: 'H' },
      'long text': { value: 'https://example.com/projects/website-redesign/invoices/2026-0042?download=pdf&lang=en&copy=customer', label: 'Download link of invoice 42' },
    },
  }),
];
