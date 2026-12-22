// The card types of the fleet plan of a `lw dev` run. A plan names the GPUs of its suppliers, so in
// `local` mode the GPU of this machine becomes one more card type, `local-docker`, in the lists.
import { isTable, type Table, tables } from './dev-fleet-table.mts';

const LOCAL = 'local-docker';

/** An offer can report less VRAM than its card type names. The fleet uses the same share. */
const VRAM_MARGIN = 0.1;

export interface CardTables {
  cards?: Record<string, Table>;
  cardSets?: Record<string, string[]>;
  groups?: Record<string, Table>;
}

const listsOf = (plan: Table): Record<string, string[]> => {
  const sets = plan.cardSets ?? plan['card-sets'] ?? plan.card_sets;
  return isTable(sets) ? (Object.fromEntries(Object.entries(sets).filter(([, list]) => Array.isArray(list))) as Record<string, string[]>) : {};
};

/** The cards, card sets and groups of a plan file with the inline plan over them by name. Only the tables that hold an entry. */
export function cardTables(file: Table, inline: Table): CardTables {
  const cards = { ...tables(file.cards), ...tables(inline.cards) };
  const cardSets = { ...listsOf(file), ...listsOf(inline) };
  const groups = { ...tables(file.groups), ...tables(inline.groups) };
  return {
    ...(Object.keys(cards).length > 0 ? { cards } : {}),
    ...(Object.keys(cardSets).length > 0 ? { cardSets } : {}),
    ...(Object.keys(groups).length > 0 ? { groups } : {}),
  };
}

const vramOf = (card: Table | undefined): number => Number(card?.vramGb ?? card?.['vram-gb'] ?? card?.vram_gb ?? Number.POSITIVE_INFINITY);

/**
 * The plan with the GPU of this machine in the card list of each group and pool whose smallest card
 * it can replace. A list that needs more VRAM stays, so its pool reports `no card`. A plan that
 * names a card at `local-docker` itself stays as it is.
 */
export function withLocalCard<P extends CardTables & { pools: Record<string, Table> }>(plan: P, host: { vramGb: number; gpuName: string }): CardTables & Pick<P, 'pools'> {
  const { cards = {}, cardSets = {}, groups = {}, pools } = plan;
  const named = Object.entries(cards).some(([name, card]) => name === LOCAL || (isTable(card.names) && card.names[LOCAL] !== undefined));
  if (Object.keys(cards).length === 0 || named) return { ...(plan.cards ? { cards } : {}), ...(plan.groups ? { groups } : {}), pools };
  const fits = (list: unknown): list is string[] => {
    if (!Array.isArray(list) || list.length === 0) return false;
    const least = Math.min(...(list as string[]).flatMap((name) => cardSets[name] ?? [name]).map((name) => vramOf(cards[name])));
    return host.vramGb >= Math.floor(least * (1 - VRAM_MARGIN));
  };
  const added = (table: Table): Table => (fits(table.cards) ? { ...table, cards: [...table.cards, LOCAL] } : table);
  const narrowed = (table: Table): Table => (fits(table.cards) ? { ...table, cards: [LOCAL] } : table);
  return {
    cards: { ...cards, [LOCAL]: { vramGb: host.vramGb, maxPriceMinor: 0, names: { [LOCAL]: [host.gpuName] } } },
    groups: Object.fromEntries(Object.entries(groups).map(([name, group]) => [name, added(group)])),
    pools: Object.fromEntries(Object.entries(pools).map(([name, pool]) => [name, narrowed(pool)])) as P['pools'],
  };
}
