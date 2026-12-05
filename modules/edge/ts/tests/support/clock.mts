// A container with CLOCK bound to a fake clock at `ms`. `EdgeManager.now()` reads it.
import { CLOCK, type Container, createContainer } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';

export function clockContainer(ms: number): { container: Container; clock: FakeClock } {
  const clock = fakeClock(new Date(ms).toISOString());
  const container = createContainer();
  container.instance(CLOCK, clock);
  return { container, clock };
}
