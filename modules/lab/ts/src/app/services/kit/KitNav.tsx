import { ListSkeleton } from '@launchwrighthq/ui/react';
import type { MouseEvent, ReactNode } from 'react';
import { kitHref, type KitLocation, type UiKitName } from '../../../services/kit-protocol.mts';
import { kitFor, type NavGroup, noAppLine } from './kit-view.mts';

export interface KitNavProps {
  groups: readonly NavGroup[];
  current: KitLocation;
  go(loc: Partial<KitLocation>): void;
  /** True when the project renders two kits: an entry of one kit then names it. */
  showKits: boolean;
  /** True while a kit has not sent its stories. */
  loading: boolean;
  /** The kits that no app of the project builds: their stories do not show, and the nav says so. */
  missing: readonly UiKitName[];
}

/** The component groups with their components. The current component has a bar on its left. */
export function KitNav({ groups, current, go, showKits, loading, missing }: KitNavProps): ReactNode {
  const open = (event: MouseEvent<HTMLAnchorElement>, loc: Partial<KitLocation>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(loc);
  };
  return (
    <nav className="kit-nav" aria-label="Components">
      <a className="kit-nav__home" href={kitHref({ view: current.view })} aria-current={current.story === undefined ? 'page' : undefined} onClick={(e) => open(e, { view: current.view })}>
        Overview
      </a>
      {groups.length === 0 && loading ? <ListSkeleton rows={8} /> : null}
      {groups.length === 0 && !loading ? <p className="kit-muted kit-nav__empty">No component matches the search.</p> : null}
      {groups.map((group) => (
        <section key={group.name} className="kit-nav__group" aria-label={group.name}>
          <h2>
            {group.name}
            <span>{group.entries.length}</span>
          </h2>
          <ul>
            {group.entries.map((entry) => {
              const loc = { kit: kitFor(entry, current.kit), story: entry.id, view: current.view };
              return (
                <li key={entry.id}>
                  <a className="kit-nav__item" href={kitHref(loc)} aria-current={entry.id === current.story ? 'page' : undefined} onClick={(e) => open(e, loc)}>
                    <span>{entry.title}</span>
                    {showKits && entry.kits.length === 1 ? <span className="kit-only">{entry.kits[0]}</span> : null}
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {missing.map((kit) => {
        const line = noAppLine(kit);
        return (
          <p key={kit} className="kit-muted kit-nav__empty" role="note">
            {`${line.title}. ${line.body}`}
          </p>
        );
      })}
    </nav>
  );
}
