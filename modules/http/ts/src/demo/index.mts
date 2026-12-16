// The mock fetch of a static demo build: browser code with no Node built-in and no Hono import.
export { demoFetch, type DemoFetchOptions, type DemoMiss } from './services/demo-fetch.mts';
export { checkFixture, type DemoFixture, fixtureFileName, loadFixtures, normalizeQuery } from './services/fixtures.mts';
export { type DemoRequest, type DemoRow } from './services/match.mts';
