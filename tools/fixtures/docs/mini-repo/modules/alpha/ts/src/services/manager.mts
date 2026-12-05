import { Manager } from '@launchwrighthq/kernel';
import type { StoreDriver } from '../drivers/store/contract.mts';

/** Builds the configured store drivers. */
export class StoreManager extends Manager<StoreDriver> {}
