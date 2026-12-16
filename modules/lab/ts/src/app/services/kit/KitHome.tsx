import { Alert, BlockSkeleton, EmptyState } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { KitApp, UiKitName } from '../../../services/kit-protocol.mts';
import { GalleryFrame } from './GalleryFrame.tsx';
import type { Catalogues, NavGroup } from './kit-view.mts';

export interface KitHomeProps {
  apps: Partial<Record<UiKitName, KitApp>>;
  groups: readonly NavGroup[];
  catalogues: Catalogues;
  /** The kit whose tiles the overview shows. */
  kit: UiKitName | undefined;
  view: { platform: string; theme: string; locale: string };
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The overview: each group as a grid of live tiles of the shown kit. A click on a tile opens the component. */
export function KitHome({ apps, groups, catalogues, kit, view }: KitHomeProps): ReactNode {
  if (Object.keys(apps).length === 0) {
    return (
      <EmptyState
        title="No app renders components"
        description="The Kit renders each component through an app of the project. Set lab.client to the Vite config of a Solid or React app, or add one to lab.apps."
      />
    );
  }
  const app = kit === undefined ? undefined : apps[kit];
  const count = groups.reduce((n, g) => n + g.entries.length, 0);
  const faults = Object.values(catalogues).flatMap((c) => c?.faults ?? []);
  return (
    <div className="kit-home">
      <header className="kit-hero">
        <h1>Components</h1>
        <p>{`${plural(count, 'component')} in ${plural(groups.length, 'group')}, live in the theme of this project. Pick one to change its props.`}</p>
      </header>
      {faults.length > 0 ? (
        <Alert tone="warning" title="Some stories have faults">
          <ul>
            {faults.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {app === undefined || groups.length === 0 ? <BlockSkeleton height={320} /> : null}
      {app !== undefined
        ? groups.map((group) => (
            <section key={group.name} className="kit-home__group" aria-label={group.name}>
              <h2>
                {group.name}
                <span>{plural(group.entries.length, 'component')}</span>
              </h2>
              <GalleryFrame app={app} gallery={`group:${group.name}`} title={`${group.name} components`} view={view} />
            </section>
          ))
        : null}
    </div>
  );
}
