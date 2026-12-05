// The fake clock lives in the kernel, so the kernel tests can use it. `@launchwrighthq/testing`
// keeps its public name.
export { type FakeClock, fakeClock, liveClocks } from '@launchwrighthq/kernel/testing';
