// Test helpers of @launchwrighthq/payments, exported as "@launchwrighthq/payments/testing".
import type { Db } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import { inbound, outboxEvents } from '@launchwrighthq/queue';
import { paymentsTables } from '../schema.mts';

export { CHAIN_ID, CHAIN_PAYER, CHAIN_TOKEN, CHAIN_TREASURY, CHAIN_TX, chainContract, paymentContract, type PaymentContractKit, seedChain } from './contract.mts';
export { fxContract, type FxContractKit } from './fx-contract.mts';

/** The tables that settlement writes: orders, payments, entitlements, and the queue inbound and outbox tables. */
export const settlementTables = [...paymentsTables, inbound, outboxEvents];

/** Creates the settlement tables in `db`. */
export async function createPaymentsTables(db: Db): Promise<void> {
  await createTables(db, settlementTables);
}

/** An in-memory PGlite Db with the settlement tables. Close it after the test. */
export async function createPaymentsTestDb(): Promise<Db> {
  return createTestDb(settlementTables);
}
