// The public API of @launchwrighthq/proxy.
export {
  FAULT_SCOPES,
  faultOf,
  MASK,
  missingCapability,
  PROXY_CAPABILITIES,
  PROXY_SCHEMES,
  PROXY_SPEC_VERSION,
  ProxyEndpoint,
  ProxyFault,
  type FaultScope,
  type Lease,
  type LeaseOptions,
  type LeaseRequest,
  type ProbeResult,
  type ProxyCapability,
  type ProxyFields,
  type ProxyProvider,
  type ProxyScheme,
  type Replacement,
} from './drivers/proxy/contract.mts';
export { DATAIMPULSE_FAULT_TOKENS, DataImpulseProxyProvider, dataimpulseConfig, type DataImpulseConfig } from './drivers/proxy/dataimpulse.mts';
export { FakeProxyProvider, fakeConfig, type FakeConfig } from './drivers/proxy/fake.mts';
export { IPROYAL_PARAMETERS, IpRoyalProxyProvider, iproyalConfig, type IpRoyalConfig } from './drivers/proxy/iproyal.mts';
export { MobileProxyProvider, mobileConfig, mobileEndpoint, mobileStatus, type MobileConfig } from './drivers/proxy/mobile.mts';
export { WebshareProxyProvider, webshareConfig, type WebshareConfig } from './drivers/proxy/webshare.mts';
export { proxyAgent, type ProxyAgentOptions } from './services/agent.mts';
export { type Assignment, type AssignRequest, type Attempt } from './services/allocator.mts';
export { type ReleaseReason } from './services/assignment-store.mts';
export {
  type BreakerCache,
  type BreakerState,
  type BreakerStore,
  CacheBreakerStore,
  CircuitBreaker,
  MemoryBreakerStore,
  type Outcome,
  outcomeOf,
  type Passage,
  type Trip,
} from './services/breaker.mts';
export { dialAddress, type DialResolve, NON_GLOBAL_IPV4, pickDialIpv4, systemResolve } from './services/dial.mts';
export { exitIdOf, secretAad, type SecretBox } from './services/exit-rows.mts';
export { type GatewayDeps, GatewayProxyProvider, type GatewaySession } from './services/gateway.mts';
export { type Centroid, type CentroidTable, centroids, distanceKm, nearestCountry, type NearestResult } from './services/geo.mts';
export { type ApiCall, type ApiFetch, apiJson, apiStatusScope } from './services/http.mts';
export { LeaseBook, pickProxy } from './services/leases.mts';
export { type BanRequest, type ProfileStatus, ProxyPool, type ProxyPoolDeps } from './services/pool.mts';
export {
  classifyProbe,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_PROBE_URL,
  defaultProbeFetch,
  type FaultTokens,
  type TokenScope,
  faultToken,
  observeError,
  observeResponse,
  type ProbeFetch,
  type ProbeObservation,
  type ProbeRules,
  probeThrough,
  type ProbeThroughOptions,
} from './services/probe.mts';
export { type ProbeConfig, probeKeys, type ProbeSettings, probeSettings } from './services/probe-settings.mts';
export { type ProfileFactory, ProxyProfiles } from './services/profiles.mts';
export { type ClaimCandidate, type ClaimContext, type ClaimFilter, defaultClaimFilter } from './services/claim.mts';
export { type Candidate, closeness, rankCandidates, type RankInput, type Ranking } from './services/rank.mts';
export { redactUrl, scrub } from './services/redact.mts';
export { type TaskRoute, taskRoute } from './services/routes.mts';
export { type SyncResult } from './services/sync.mts';
export { chainLinks, DIRECT, type ProfileConfig, proxyConfig, type ProxyConfig, type TaskConfig } from './config.mts';
export * from './events.mts';
export { proxyCommand } from './commands/proxy.command.mts';
export { proxyProvider } from './provider.mts';
export { proxyAssignments, proxyBans, proxyExits, proxyTables } from './schema.mts';
export { PROXY, PROXY_CLAIM_FILTER } from './tokens.mts';
