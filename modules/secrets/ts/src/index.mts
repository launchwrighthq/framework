// The public API of @launchwrighthq/secrets.
export { STORE_CAPABILITIES, STORE_SPEC_VERSION, type SecretsDriver, type StoreCapability } from './drivers/store/contract.mts';
export { FakeSecretsDriver } from './drivers/store/fake.mts';
export { FileSecretsDriver } from './drivers/store/file.mts';
export { InfisicalSecretsDriver } from './drivers/store/infisical.mts';
export { type GithubFetch, GithubSecretsDriver, sealForGithub } from './drivers/store/github.mts';
export { type ResealColumn, secretsCommand, type SecretsCommandOptions } from './commands/secrets.command.mts';
export {
  isForeignSealed,
  LEGACY_KEY_ENCODINGS,
  LEGACY_LAYOUTS,
  LegacyBox,
  legacyBoxOf,
  type LegacyKeyEncoding,
  legacyKeyBytes,
  type LegacyLayout,
  type LegacyReaders,
} from './services/legacy-box.mts';
export {
  aadTemplate,
  base32,
  PLAIN_ENCODINGS,
  type PlainEncoding,
  plainText,
  reseal,
  type ResealOptions,
  type ResealReport,
  type ResealRow,
  type ResealTarget,
} from './services/reseal.mts';
export { InstanceSecretsDriver } from './drivers/store/instance.mts';
export { DeferredAwsStoreDriver } from './services/aws-deferred.mts';
export {
  AWS_AUTH_ERRORS,
  AWS_TRANSIENT_ERRORS,
  type AwsCredentialProvider,
  type AwsCredentials,
  awsCredentials,
  type AwsErrorFacts,
  type AwsErrorKind,
  awsErrorName,
  awsKeys,
  type AwsOverrides,
  bothKeys,
  classifyAwsError,
  unpairedKey,
} from './services/aws.mts';
export { parseDotenv } from './services/dotenv.mts';
export { instanceCredentials, instanceRegion, type InstanceCredentialOptions } from './services/instance-credentials.mts';
export { SecretsManager } from './services/manager.mts';
export { NoSecretStore } from './services/no-store.mts';
export { keyWords, SECRET_KEY_PATTERN, SECRET_WORDS } from '@launchwrighthq/kernel';
export { REDACTED, redact, type RedactOptions } from './services/redact.mts';
export { type KeyInput, KEYED_PREFIX, SEALED_PREFIX, SealedBox, type SealedBoxOptions, sealedKeyId } from './services/sealed-box.mts';
export { DEFAULT_KEY_ID, ENV_KEY_PATTERN, KEY_ID_PATTERN, keysFromEnv, sealedOptionsFromEnv, type SealedKeyOptions } from './services/sealed-keys.mts';
export { type PlanDeps, type PlanRun, type PlanSpawner, RESEAL_SCRIPT, ROTATE_PLAN, runPlan } from './services/reseal-plan.mts';
export {
  type LegacyReaderConfig,
  legacyReaderConfig,
  redactListsConfig,
  type SealedColumnConfig,
  sealedColumnConfig,
  type SecretsConfig,
  secretsConfig,
} from './config.mts';
export { secretsProvider } from './provider.mts';
export { SEALED_BOX, SECRETS, SECRETS_ENV } from './tokens.mts';
