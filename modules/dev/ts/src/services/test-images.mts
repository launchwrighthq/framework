// Test services of any image: the `testing.services` entries that name an image. They run in a
// Compose project of their own per checkout, `lw-test-<checkout>`, beside the shared `lw-test`.
import type { ComposeService } from './compose.mts';
import { imageServiceYaml } from './image-services.mts';

/**
 * One test service of any image. `ports` maps a name to a container port. `env` gives the run its
 * keys, with `{port.<name>}` as the host port. `health` is a shell command in the container.
 */
export interface TestImage {
  name: string;
  image: string;
  ports: Record<string, number>;
  env: Record<string, string>;
  containerEnv: Record<string, string>;
  health?: string;
}

/** The registry owner of a port of a test image: one lease per checkout, service and port. */
export function testImageOwner(prefix: string, root: string, service: string, port: string): string {
  return `${prefix}${root}#${service}#${port}`;
}

/** The services of `images`, each container port on the host port that `hostPort` gives it. */
export function testImageServices(images: readonly TestImage[], hostPort: (service: string, port: string) => number): ComposeService[] {
  return images.map((i) => {
    const ports = Object.entries(i.ports).map(([name, container]) => ({ name, container, host: hostPort(i.name, name) }));
    return {
      kind: 'image',
      name: i.name,
      image: i.image,
      port: ports[0]?.host ?? 0,
      when: 'always',
      migrate: false,
      optional: false,
      source: 'testing.services',
      keys: { ports, env: i.env, containerEnv: i.containerEnv, volumes: {}, ...(i.health === undefined ? {} : { health: i.health }) },
    };
  });
}

/** The text of the compose file of the test images of one checkout. Test data is disposable: no volume. */
export function renderTestImages(project: string, services: readonly ComposeService[]): string {
  const lines = ['# Written by lw test services. Do not edit.', `name: ${project}`, 'services:'];
  for (const s of services) lines.push(...imageServiceYaml(s, s.keys!));
  return `${lines.join('\n')}\n`;
}
