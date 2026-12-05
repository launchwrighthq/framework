// lw-allow ssr.module-state: the cart holds product ids that no request changes
export const cart = new Set<string>(['a1', 'b2']);

export const prices = new Map<string, number>(); // lw-allow ssr.module-state: a cache of a fixed price list
