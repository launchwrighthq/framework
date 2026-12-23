// The public API of @launchwrighthq/auth.
export { type AuthConfig, authConfig, type HandoffTarget, type HandoffUrlResolver } from './config.mts';
export {
  type AuthMethod,
  type ChallengeOptions,
  type ChallengeStore,
  type CodeUse,
  type Delivery,
  type LinkUse,
  type MethodCapability,
  type MethodContext,
  type MethodFacts,
  METHOD_SPEC_VERSION,
  type PasswordStore,
  type StartResult,
  type VerifiedIdentity,
} from './drivers/method/contract.mts';
export { AppleMethod, appleConfig } from './drivers/method/apple.mts';
export { DeviceMethod, deviceConfig } from './drivers/method/device.mts';
export { EmailOtpMethod, emailOtpConfig } from './drivers/method/email-otp.mts';
export { FakeMethod, fakeMethodConfig } from './drivers/method/fake.mts';
export { GoogleMethod, googleConfig } from './drivers/method/google.mts';
export { MagicLinkMethod, magicLinkConfig } from './drivers/method/magic-link.mts';
export { hashPassword, isLegacyHash, PasswordMethod, passwordConfig, scryptParams, verifyPassword } from './drivers/method/password.mts';
export {
  type InitDataCheckInput,
  initDataBotId,
  TelegramInitDataMethod,
  telegramInitDataConfig,
  type TelegramInitDataDeps,
  type TelegramMiniApp,
  telegramMiniApp,
  verifyInitData,
  type VerifiedInitData,
  verifySignedInitData,
  verifyWithTelegram,
} from './drivers/method/telegram-initdata.mts';
export { TelegramOidcMethod, telegramOidcConfig } from './drivers/method/telegram-oidc.mts';
export { endImpersonation, FACTS_COOKIE, impersonationCookies, ORIGIN_COOKIE, OIDC_COOKIE, SECOND_FACTOR_COOKIE, signInRequest, TRUSTED_COOKIE } from './http/handlers.mts';
export { authIdentityPermissions, authPermissions } from './permissions.mts';
export { AUTH_MAIL_TEMPLATES, authProvider } from './provider.mts';
export { type AuthRouteOptions, authRoutes, authRouteTable, consoleKindRoutes, consoleKindRouteTable } from './routes.mts';
export {
  authTables,
  type ConsoleLinkIntent,
  consoleLinks,
  devices,
  emailCodes,
  events,
  type FirstTouch,
  identities,
  linkTokens,
  magicLinks,
  type MergePlan,
  merges,
  type Place,
  recoveryCodes,
  sessions,
  totp,
  trustedBrowsers,
  users,
  visitors,
} from './schema/index.mts';
export {
  AuthService,
  IMPERSONATE_PERMISSION,
  type SecondFactorNeeded,
  type SecondFactorProof,
  type SignedIn,
  type SignInOutcome,
  type SignInRequest,
} from './services/auth.mts';
export { DbChallengeStore } from './services/challenges.mts';
export {
  type ConsoleKind,
  type ConsoleKindInput,
  ConsoleKindRegistry,
  type ConsoleLinkKind,
  type ConsolePrincipal,
  type ConsoleSessionInput,
  OPERATOR_KIND,
  type PrincipalQuery,
  type PrincipalResolver,
} from './services/console-kinds.mts';
export { type ConsoleLimit, type ConsoleLinkFilter, type ConsoleLinkRow, ConsoleLinkService, type MintedConsoleLink, type NewConsoleLink } from './services/console-links.mts';
export { type AccessFilter, ConsoleSessionService, type Entered, type EnterRequest } from './services/console-sessions.mts';
export { type AudienceSettings, DEFAULT_AUDIENCE, routeAudience, sessionAudience } from './services/audiences.mts';
export { attachSession, permissionGuard, requestTenant, sessionActorOf, sessionGuard, sessionGuardFor } from './services/guard.mts';
export type { Continuation } from './services/continuation.mts';
export { AuthMethodManager } from './services/methods.mts';
export { OidcMethod, oidcBaseConfig, pkceChallenge } from './services/oidc.mts';
export {
  base32Decode,
  base32Encode,
  codeAt,
  matchTotp,
  newRecoveryCode,
  newTotpSecret,
  normalRecoveryCode,
  otpauthUri,
  RECOVERY_CODE_COUNT,
  recoveryCodeHash,
  STEP_SECONDS,
  stepAt,
} from './services/otp.mts';
export { decodeHeaderText, type DeviceForm, deviceOf, type EdgeHeaders, parseUserAgent, placeOf, type PlaceOptions, type UserAgentFacts, validTimezone } from './services/place.mts';
export { type AuthRecipient, type AuthRecipientResolver, authRecipients } from './services/recipients.mts';
export {
  type EndedSession,
  type EndReason,
  type NewSession,
  REVOKE_PERMISSION,
  type SessionActor,
  type SessionInfo,
  type SessionKind,
  type SessionPageQuery,
  SessionService,
  type SessionSettings,
  type Transport,
  type VerifyOptions,
} from './services/sessions.mts';
export { AuthActivity, type AuthEventInput, type AuthEventKind, type AuthEventRow, type EventSink } from './services/activity.mts';
export { type DeviceOwner, type DeviceReport, deviceReport, type DeviceRow, DeviceService, type DeviceSettings, type Surface, SURFACES } from './services/devices.mts';
export {
  type AccountFoldHook,
  type AdoptVisitorContext,
  type FoldContext,
  FoldHookRegistry,
  type ForgetDeviceContext,
  type MergeOrigin,
  type RankQuery,
  rbacFoldHook,
  type RefuseQuery,
} from './services/fold-hooks.mts';
export { LINK_TOKEN_KINDS, type LinkTokenKind, type LinkTokenRow, LinkTokenService, type NewLinkToken } from './services/link-tokens.mts';
export { AccountLinker, type LinkOutcome, type LinkPlan, linkRefused } from './services/linker.mts';
export { AccountMerger, CORE_STEP, type MergeDecision, type MergeInput, type MergeRow } from './services/merger.mts';
export { type PurgeReport, purgeAuth } from './services/purge.mts';
export { type EraseOptions, type EraseReport, type UserDataDeps, UserDataService, type UserExport } from './services/user-data.mts';
export { auditUserDataHook, authUserDataHook, ERASED, erasedActor } from './services/user-data-hooks.mts';
export { bearerToken, clientFacts, DEVICE_HEADER, edgeTrusted, REMEMBER_HEADER, requestPlace, SURFACE_HEADER, TIMEZONE_HEADER, TRANSPORT_HEADER } from './services/request.mts';
export { requireStepUp, SecondFactorManager, STEP_UP_HEADER, STEP_UP_REQUIRED_HEADER, type StepUpExtra, type StepUpOptions } from './services/second-factor.mts';
export { type PendingJoin, type VisitorRow, VisitorService, type VisitorSettings } from './services/visitors.mts';
export {
  SECOND_FACTOR_SPEC_VERSION,
  type SecondFactorCapability,
  type SecondFactorDriver,
  type SecondFactorProof as SecondFactorDriverProof,
  type SecondFactorResult,
} from './drivers/second-factor/contract.mts';
export { FakeSecondFactor } from './drivers/second-factor/fake.mts';
export { TotpSecondFactor } from './drivers/second-factor/totp.mts';
export * from './events.mts';
export { ACCOUNTS_COOKIE } from './services/acting-account.mts';
export { type Enrollment, TOTP_AAD_TEMPLATE, TotpService } from './services/totp.mts';
export { type UserCreatedContext, type UserCreatedHook, UserCreatedHookRegistry } from './services/user-created-hooks.mts';
export { InitDataBotRegistry, type InitDataBotResolver } from './services/init-data-bots.mts';
export { type Identity, type Resolution, type User, type UserListFilter, UserListFilters, type UserListScope, type UserPageQuery, UserRepository } from './services/users.mts';
export type { UserSearchHook } from '@launchwrighthq/db';
export {
  ACCOUNT_LINKER,
  ACCOUNT_MERGER,
  AUTH,
  AUTH_ACTIVITY,
  AUTH_EVENT_SINK,
  AUTH_FOLD_HOOKS,
  AUTH_METHODS,
  AUTH_SECOND_FACTORS,
  AUTH_USER_DATA_HOOKS,
  CONSOLE_KINDS,
  CONSOLE_LINKS,
  CONSOLE_SESSIONS,
  DEVICES,
  INIT_DATA_BOTS,
  LINK_TOKENS,
  SESSIONS,
  TOTP,
  USER_CREATED_HOOKS,
  USER_DATA_SERVICE,
  USER_LIST_FILTERS,
  USERS,
  VISITORS,
} from './tokens.mts';
