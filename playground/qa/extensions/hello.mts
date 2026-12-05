// A project QA extension: `lw qa hello`, and the device kind `hello-phone`. The kind goes through
// `@launchwrighthq/qa-adapter/device`, the framework path, so `lw qa device` reads the same
// registry.
import type { QaExtension } from '@launchwrighthq/qa-adapter';
import { registerDeviceKind } from '@launchwrighthq/qa-adapter/device';

registerDeviceKind('hello-phone', { access: 'adb', target: 'android-adb' });

export const qaExtension: QaExtension = {
  name: 'playground-hello',
  subcommands: {
    hello: async () => ({
      name: 'hello',
      summary: 'Print a greeting from the playground QA extension.',
      run: async (args: string[], opts: { out: (line: string) => void }) => {
        opts.out(`hello ${args.join(' ') || 'playground'}`);
        return 0;
      },
    }),
  },
};
