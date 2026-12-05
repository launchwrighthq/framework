// The `lw qa` extension that adds `lw qa ssr`. The command module loads on first use.
import type { QaExtension } from '@launchwrighthq/qa-engine';

export const qaSsrExtension: QaExtension = {
  name: 'qa-ssr',
  subcommands: { ssr: async () => (await import('./command.mts')).default },
};
