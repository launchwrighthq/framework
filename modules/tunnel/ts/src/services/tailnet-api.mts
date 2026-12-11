// The verbs of the dev tailnet and what they work with: the machine, the scope and the outside effects.
export { privateDir, writeAtomic } from './private-files.mts';
export {
  type AdminStepRunner,
  checkInstanceNames,
  driverSettings,
  type Loaded,
  loadTailnet,
  loadWith,
  machineScope,
  TAILNET_LOGIN_MS,
  type Tailnet,
  type TailnetDeps,
  type TailnetInstance,
  type TailnetScope,
} from './tailnet.mts';
export { absoluteBinary, lanRecords, lanVerb, localVerb, namedInstances, resolvedInstances, type SyncOptions, type SyncResult, syncAccess } from './tailnet-access.mts';
export { type DoctorLine, doctorLines, type DoctorScope, doctorVerb, installCommand, printDoctor } from './tailnet-doctor.mts';
export { defaultMachineDir, type TailnetHost, tailnetHostOf, toolHost } from './tailnet-host.mts';
export { type AnsweringInstance, answeringInstances, type MachineInstances, recordTailnet, type TailnetMember, type TailnetRecord, writeFirstMachine } from './tailnet-adopt.mts';
export { otherTailnetFix, requireTailnet } from './tailnet-check.mts';
export { type AddedInstance, type AddResult, addVerb, addWith, joinOptions, removeVerb, type TailnetStatus, statusVerb } from './tailnet-instances.mts';
export { defaultMachine, type Machine, machineFile, readMachine, type SecretFile, secretFile, tailnetPlace } from './tailnet-machine.mts';
export { adminRunner, portProbe, programRunner, systemTailnetDeps } from './tailnet-runners.mts';
export { devTags, foreignItems, POLICY_OWNER, type PolicyChange, type PolicyFile, type PolicyItem, policyDifference, policyItems, tailnetPolicy } from './tailnet-policy.mts';
export { globalPolicyFetch, type LivePolicy, type PolicyApi, policyApi, type PolicyFetch, oauthClientId, TAILSCALE_API } from './tailnet-policy-http.mts';
export { type PolicyOptions, type PolicyReport, type PolicyVerdict, policyVerb } from './tailnet-policy-verb.mts';
export { type SetupOptions, setupVerb } from './tailnet-setup.mts';
export { type TailnetVerbs, tailnetVerbs } from './tailnet-verbs.mts';
