import { Alert, ListSkeleton } from '@launchwrighthq/ui/react';
import { type ReactNode, useMemo, useState } from 'react';
import { KIT_PAGE, type KitApp, type KitLocation, type UiKitName } from '../../../services/kit-protocol.mts';
import { useLab } from '../context.mts';
import type { KitInfo } from '../types.mts';
import { useLoad } from '../use-load.mts';
import { KitHome } from './KitHome.tsx';
import { KitNav } from './KitNav.tsx';
import { KitStoryView } from './KitStoryView.tsx';
import { type Chrome, KitTopBar, keepChrome, readChrome } from './KitTopBar.tsx';
import { type Catalogues, kitFor, kitsWithoutApp, navEntries, navGroups, noAppLine, storyOf } from './kit-view.mts';
import { type KitMessages, useKitMessages } from './use-kit-messages.mts';

/** The first app of each kit. A second app of the same kit renders no story. */
export function appsByKit(apps: readonly KitApp[]): Partial<Record<UiKitName, KitApp>> {
  const out: Partial<Record<UiKitName, KitApp>> = {};
  for (const app of apps) out[app.kit] ??= app;
  return out;
}

/** Hidden frames that send the story list of each kit that has not sent it yet. */
function CatalogueFrames({ apps, catalogues }: { apps: Partial<Record<UiKitName, KitApp>>; catalogues: Catalogues }): ReactNode {
  return Object.values(apps)
    .filter((app) => catalogues[app.kit] === undefined)
    .map((app) => <iframe key={app.kit} className="kit-probe" hidden title={`Stories of the ${app.kit} kit`} src={`${app.base}${KIT_PAGE}`} />);
}

interface BodyProps {
  info: KitInfo;
  loc: KitLocation;
  search: string;
  chrome: Chrome;
  messages: KitMessages;
  go(l: Partial<KitLocation>, opts?: { replace?: boolean }): void;
}

function Body({ info, loc, search, chrome, messages, go }: BodyProps): ReactNode {
  const apps = appsByKit(info.apps);
  if (loc.story !== undefined && loc.kit !== undefined && info.apps.length > 0 && apps[loc.kit] === undefined) {
    const line = noAppLine(loc.kit);
    return <Alert tone="warning" title={line.title}>{`${line.body} The story ${loc.story} shows then.`}</Alert>;
  }
  const entries = navEntries(messages.catalogues);
  const entry = entries.find((e) => e.id === loc.story);
  const kit = entry === undefined ? undefined : kitFor(entry, loc.kit);
  const story = storyOf(messages.catalogues, kit, loc.story);
  const app = kit === undefined ? undefined : apps[kit];
  if (story !== undefined && app !== undefined && kit !== undefined && entry !== undefined) {
    return <KitStoryView entry={story} kit={kit} kits={entry.kits} app={app} info={info} loc={loc} chrome={chrome} actions={messages.actions} error={messages.error} go={go} onClearActions={messages.clearActions} />;
  }
  if (loc.story !== undefined && Object.keys(messages.catalogues).length === Object.keys(apps).length) {
    return <Alert tone="warning" title="No such component">{`No kit of this project has a story ${loc.story}. Pick a component on the left.`}</Alert>;
  }
  const shown = loc.kit ?? (Object.keys(apps)[0] as UiKitName | undefined);
  const view = { platform: loc.view.platform ?? 'web', theme: loc.view.theme ?? chrome, locale: loc.view.locale ?? info.locales[0] ?? 'en' };
  const groups = navGroups(entries.filter((e) => shown !== undefined && e.kits.includes(shown)), search);
  return <KitHome apps={apps} groups={groups} catalogues={messages.catalogues} kit={shown} view={view} />;
}

/** The Kit: a full-window component browser over the Lab, with its own bar, nav and light or dark look. */
export function KitScreen({ loc }: { loc: KitLocation }): ReactNode {
  const { api, win, location } = useLab();
  const info = useLoad(() => api.kit(), [api]);
  const shownKit = (): UiKitName | undefined => loc.kit ?? info.data?.apps[0]?.kit;
  const messages = useKitMessages(win, (story) => location.goKit({ kit: shownKit(), story, view: loc.view }));
  const [search, setSearch] = useState('');
  const [chrome, setChrome] = useState<Chrome>(() => readChrome(win));
  const groups = useMemo(() => navGroups(navEntries(messages.catalogues), search), [messages.catalogues, search]);
  const apps = info.data === undefined ? {} : appsByKit(info.data.apps);
  const onChrome = (next: Chrome): void => {
    keepChrome(win, next);
    setChrome(next);
  };
  return (
    <div className="kit-shell" data-chrome={chrome} data-theme={chrome}>
      <KitTopBar search={search} onSearch={setSearch} chrome={chrome} onChrome={onChrome} onHome={() => location.goKit({ view: loc.view })} onLab={() => location.go(null)} />
      {info.error ? <Alert tone="error" title="The Kit apps did not start">{info.error.message}</Alert> : null}
      {info.data === undefined && !info.error ? <ListSkeleton rows={6} /> : null}
      {info.data !== undefined ? (
        <div className="kit-layout">
          <CatalogueFrames apps={apps} catalogues={messages.catalogues} />
          <KitNav
            groups={groups}
            current={loc}
            go={(l) => location.goKit(l)}
            showKits={Object.keys(apps).length > 1}
            missing={kitsWithoutApp(apps)}
            loading={info.data.apps.some((app) => messages.catalogues[app.kit] === undefined)}
          />
          <main className="kit-main">
            <Body info={info.data} loc={loc} search={search} chrome={chrome} messages={messages} go={location.goKit} />
          </main>
        </div>
      ) : null}
    </div>
  );
}
