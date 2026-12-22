// `@launchwrighthq/telegram/bots`: the bot registry, the token vault drivers and the BotFather checklist.
export { ConfigTokenVault } from './drivers/vault/config.mts';
export { type TokenVault, VAULT_CAPABILITIES, VAULT_SPEC_VERSION, type VaultBot } from './drivers/vault/contract.mts';
export { FakeTokenVault } from './drivers/vault/fake.mts';
export { SealedTokenVault, tokenAad } from './drivers/vault/sealed.mts';
export { SecretsTokenVault, secretsVaultConfig } from './drivers/vault/secrets.mts';
export { BOTFATHER_ROWS, type ChecklistItem, checklistFor, type ChecklistRow, type ChecklistStatus, unknownChecklistKeys } from './services/checklist.mts';
export type { ReceiptState, ReceiptStates } from './services/setup/wanted.mts';
export { type BotInspection, inspectBot } from './services/inspect.mts';
export { type ManagedBotHandler, managedBotsFeature } from './services/managed.mts';
export { Activation, type ActivationDeps, type ActivationDuties, type ActivationOutcome, type ActivationResult, ownerOutside, STEP_MESSAGE_MAX } from './services/activation.mts';
export { defaultCard, LEASE_STATE, LEASED_FEATURE, leasedBotsFeature } from './services/leased-bot.mts';
export { HOLDING, type Lease, LEASE_STATES, type LeaseState, LeaseStore, leaseOf, type OpenLease, type PooledBot, stepsOf, WAITING } from './services/leases.mts';
export { type CardInput, type LeasedCommand, type LeaseOwner, type LeaseStart, type ManagedBotHooks, ManagedBotRegistry, type WelcomeCard } from './services/managed-hooks.mts';
export { ManagedBotSync, type ManagedSyncDeps, type ManagedSyncSummary } from './services/managed-sync.mts';
export { type AssignResult, type ManagedBotOutcome, ManagedBotManager, type ManagerDeps } from './services/manager.mts';
export { MANAGED_SYNC_LOCK, managedSyncJob } from './jobs/managed-sync.job.mts';
export { type AddBotInput, BotRegistry, type RegisteredBot, type RegistryDeps, type StaticBot } from './services/registry.mts';
export { BotSync, type BotSyncDeps, type BotSyncResult } from './services/sync.mts';
