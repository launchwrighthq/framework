// @launchwrighthq/abtests/client: the framework-free client core of A/B tests.
// The client never picks a group. It reads the launch answer, posts exposures and actions, and
// keeps the last known groups for paint only, so the page does not flash the first group.
export {
  type AbtestEventBody,
  type AbtestsClient,
  type AbtestsClientOptions,
  createAbtests,
  type LaunchAnswer,
} from './services/store.mts';
