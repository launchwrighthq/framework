// An own server entry: the generated one gives way to it.
export const library = 'own';
export const pages = {};
export function createRenderer(): { own: true } {
  return { own: true };
}
