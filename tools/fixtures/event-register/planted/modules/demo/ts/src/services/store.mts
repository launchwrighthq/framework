// Planted source of the event-register guard: an outbox write whose name is a constant of the file.
declare function writeOutbox(tx: unknown, event: { name: string; payload: unknown; tenantId: string | null }): Promise<string>;

const RENAMED = 'demo.item_renamed';

export async function rename(tx: unknown, id: string): Promise<void> {
  await writeOutbox(tx, { name: RENAMED, payload: { id }, tenantId: null });
}
