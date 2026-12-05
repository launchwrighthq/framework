import { provider } from '@launchwrighthq/kernel';

/**
 * The bindings of __NAME__: replace a module binding, extend a driver manager, listen to events.
 * Add the modules that this provider needs to `requires`.
 */
export default provider({
  name: 'app',
  requires: ['kernel'],
  register: () => undefined,
});
