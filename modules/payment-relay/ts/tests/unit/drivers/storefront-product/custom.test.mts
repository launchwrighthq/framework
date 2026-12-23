import { col, type Db, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { CatalogueProductDriver } from '../../../../src/drivers/storefront-product/catalogue.mts';
import type { ProductDelivery } from '../../../../src/drivers/storefront-product/contract.mts';

const receipts = table('custom', 'receipts', { eventId: col.text().primaryKey() });

class CustomDriver extends CatalogueProductDriver {
  override async deliver(input: ProductDelivery, opts: { tx: Db }): Promise<void> {
    await super.deliver(input, opts);
    await opts.tx.insert(receipts).values({ eventId: input.eventId });
  }
}

describe('Custom storefront tables', () => {
  let db: Db;
  afterEach(async () => {
    await db?.close();
  });

  it('commits and rolls back custom delivery inside the relay transaction', async () => {
    db = await createTestDb([receipts]);
    const driver = new CustomDriver();
    const event = { consumer: 'client', checkoutId: 'purchase', eventId: 'settled', effect: 'paid' };
    await expect(db.transaction(async (tx) => {
      await driver.deliver(event, { tx });
      throw new LaunchwrightError('custom.rollback', 'Cancel the transaction.');
    })).rejects.toMatchObject({ code: 'custom.rollback' });
    expect(await db.select().from(receipts)).toEqual([]);
    await db.transaction((tx) => driver.deliver(event, { tx }));
    expect(await db.select().from(receipts)).toEqual([{ eventId: event.eventId }]);
  });
});
