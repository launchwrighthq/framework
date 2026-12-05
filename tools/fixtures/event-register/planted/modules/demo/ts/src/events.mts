// Planted source of the event-register guard: one listed event, one unlisted with a constant out of
// style, and one with the name prefix of another module.
declare function defineEvent<T>(name: string): { name: string; payload?: T };

export const itemCreated = defineEvent<{ id: string }>('demo.item_created');
export const ITEM_MOVED = defineEvent<{ id: string; to: string }>('demo.item_moved');
export const itemSold = defineEvent('other.item_sold');
