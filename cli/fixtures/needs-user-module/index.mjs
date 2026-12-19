// A provider whose registration sets a flag that the fixture command of needs prints.
export const needsUserProvider = {
  name: 'needs-user',
  requires: ['kernel'],
  register() {
    globalThis.__lwNeedsUserBooted = true;
  },
};
