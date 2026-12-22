// The public API of @launchwrighthq/console on the server. The React shell, kit and pages are
// `@launchwrighthq/console/react`; the bundle guard is `@launchwrighthq/console/vite`; the
// endpoints of optional modules are `/analytics` and `/audit`. The queue endpoints (`queueConsole`)
// read the queue tables by SQL and sit here. Only the cancel action loads `queue`, an optional peer.
export { type ConsoleConfig, consoleConfig } from './config.mts';
export {
  CONSOLE_PERMISSION_SETS,
  consoleAnalyticsPermissions,
  consoleKeysPermissions,
  consolePermissions,
  consoleSettingsPermissions,
} from './permissions.mts';
export { consoleProvider } from './provider.mts';
export { consoleQueuePermissions, queueConsole } from './http/queue.mts';
export { type ConsoleExtension, consoleRoutes, type ConsoleRoutesOptions, RELEASE_HEADER } from './routes.mts';
export type { QueueWake, WokenJob } from './services/queue-actions.mts';
export * from './services/queue-wire.mts';
export { consoleTables, preferences } from './schema.mts';
export { type ConsoleInfo, consoleInfo, consoleModules, consoleSettings, installedModules, meOf, MOUNTED_ONLY_MODULES, type OperatorProfile, type OperatorProfileSource } from './services/info.mts';
export { PREFERENCE_KEY, type PreferenceOwner, type PreferenceService, PreferenceStore } from './services/preferences.mts';
export { holdsGlobally, requireGlobalLeaf } from './services/global-leaf.mts';
export { refusalStatus, refusing } from './services/refusals.mts';
export { type AdminQuery, listAdmins, listRoles } from './services/roles.mts';
export * from './services/wire.mts';
export { CONSOLE_KINDS, CONSOLE_PREFERENCES, CONSOLE_QUEUE_WAKE } from './tokens.mts';
export { dropMarked, markedField, markedRow, marksOf } from './services/answer-marks.mts';
export { type ConsoleKindDef, ConsoleKinds, type KindSession, sameHost, type TwinCache, type TwinOrg, type TwinScope } from './services/console-kinds.mts';
export { consoleHostGate, hostAllows, isEdgePath, MCP_PATH, OAUTH_METADATA_PATHS, underKind } from './services/host-gate.mts';
export {
  stampTwinScope,
  type TwinBuilder,
  TWIN_CACHE_TTL_MS,
  type TwinEndpoint,
  type TwinEndpointDef,
  type TwinEndpointOptions,
  twinEndpoint,
  needsEach,
  twinEndpoints,
  type TwinLeaves,
  twinRoutes,
  type TwinRoutesOptions,
  type TwinSees,
} from './services/twin.mts';
