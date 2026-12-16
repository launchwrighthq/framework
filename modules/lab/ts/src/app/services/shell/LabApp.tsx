import { type ReactNode, useCallback, useMemo, useState } from 'react';
import type { LabApi } from '../api.mts';
import { LabContext, type LabContextValue } from '../context.mts';
import { readPerson, savePerson } from '../person.mts';
import { useLabLocation } from '../use-location.mts';
import { useLoad } from '../use-load.mts';
import { KitScreen } from '../kit/KitScreen.tsx';
import { HomeView } from '../views/HomeView.tsx';
import { ExperimentScreen } from './ExperimentScreen.tsx';
import { Sidebar } from './Sidebar.tsx';

export interface LabAppProps {
  api: LabApi;
  /** Default: the page's window. */
  win?: Window;
  /** Loads `extend.tsx` by URL. Default: a dynamic import through the app's Vite server. */
  loadModule?: (url: string) => Promise<unknown>;
}

const importModule = (url: string): Promise<unknown> => import(/* @vite-ignore */ url);

/** The Lab app: the sidebar on every screen, and the home list, one experiment or the Kit section by the URL. */
export function LabApp({ api, win = window, loadModule = importModule }: LabAppProps): ReactNode {
  const location = useLabLocation(win);
  const [person, setPersonState] = useState(() => readPerson(win));
  const list = useLoad(() => api.experiments(), [api]);

  const setPerson = useCallback(
    (name: string) => {
      if (!savePerson(win, name)) return false;
      setPersonState(name);
      return true;
    },
    [win],
  );
  const value = useMemo<LabContextValue>(
    () => ({ api, win, location, person, setPerson, loadModule, refreshList: list.reload }),
    [api, win, location, person, setPerson, loadModule, list.reload],
  );
  const experiments = list.data ?? [];

  return (
    <LabContext.Provider value={value}>
      {location.kit ? (
        <KitScreen loc={location.kit} />
      ) : (
        <div className="lab-app">
          <Sidebar experiments={experiments} current={location.slug} />
          <main className="lab-main">{location.slug ? <ExperimentScreen key={location.slug} slug={location.slug} /> : <HomeView experiments={experiments} error={list.error} />}</main>
        </div>
      )}
    </LabContext.Provider>
  );
}
