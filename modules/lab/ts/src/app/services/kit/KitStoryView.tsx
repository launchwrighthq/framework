import { Alert, ToggleGroup } from '@launchwrighthq/ui/react';
import { presetProps, type StoryEntry } from '@launchwrighthq/ui/stories';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import { CANVAS_DEVICE, changedProps, type KitApp, type KitLocation, storyCode, type UiKitName } from '../../../services/kit-protocol.mts';
import type { KitInfo } from '../types.mts';
import { deviceLabel } from '../ui/fit.mts';
import { CodeView } from './CodeView.tsx';
import { GalleryFrame } from './GalleryFrame.tsx';
import { KitFrame } from './KitFrame.tsx';
import { KitPanel, PropsTable } from './KitPanel.tsx';
import type { ActionCall } from './use-kit-messages.mts';

const KIT_LABELS: Record<UiKitName, string> = { solid: 'Solid', react: 'React' };
const PLATFORM_LABELS: Record<string, string> = { web: 'Web', telegram: 'Telegram', pwa: 'PWA' };
const THEMES = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];
const TABS = ['Preview', 'Variants', 'Code', 'Props'] as const;
type Tab = (typeof TABS)[number];
const STAGE = { width: 760, height: 560 };

export interface FrameView {
  device: string;
  platform: string;
  theme: string;
  locale: string;
}

export interface KitStoryViewProps {
  entry: StoryEntry;
  kit: UiKitName;
  /** The kits that have a story of this id. */
  kits: readonly UiKitName[];
  app: KitApp;
  info: KitInfo;
  loc: KitLocation;
  /** The theme of a frame whose view names none: the look of the Kit screens. */
  chrome: 'light' | 'dark';
  actions: readonly ActionCall[];
  error: string | undefined;
  go(loc: Partial<KitLocation>, opts?: { replace?: boolean }): void;
  onClearActions(): void;
}

/** The device, platform, theme and locale of the preview frame. */
function FrameSwitchers({ info, view, onView }: { info: KitInfo; view: FrameView; onView(key: string, value: string): void }): ReactNode {
  return (
    <div className="kit-toolbar" role="toolbar" aria-label="Preview">
      <ToggleGroup label="Device" items={[{ value: CANVAS_DEVICE, label: 'Canvas' }, ...info.devices.map((d) => ({ value: d.name, label: deviceLabel(d.name) }))]} value={view.device} onChange={(v) => onView('device', v)} />
      <ToggleGroup label="Platform" items={info.platforms.map((p) => ({ value: p, label: PLATFORM_LABELS[p] ?? p }))} value={view.platform} onChange={(v) => onView('platform', v)} />
      <ToggleGroup label="Theme" items={THEMES} value={view.theme} onChange={(v) => onView('theme', v)} />
      {info.locales.length > 1 ? <ToggleGroup label="Locale" items={info.locales.map((l) => ({ value: l, label: l }))} value={view.locale} onChange={(v) => onView('locale', v)} /> : null}
    </div>
  );
}

/** The tab list of a story. The arrow keys move between the tabs. */
function TabBar({ tab, onTab }: { tab: Tab; onTab(tab: Tab): void }): ReactNode {
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length] as Tab;
    onTab(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`#kit-tab-${next}`)?.focus();
  };
  return (
    <div className="kit-tabs" role="tablist" aria-label="Story" onKeyDown={onKey}>
      {TABS.map((t) => (
        <button key={t} id={`kit-tab-${t}`} type="button" role="tab" aria-selected={t === tab} aria-controls={`kit-panel-${t}`} tabIndex={t === tab ? 0 : -1} onClick={() => onTab(t)}>
          {t}
        </button>
      ))}
    </div>
  );
}

/** One story: the header, the tabs, and the panel of the tab. The preview stays mounted, so its frame keeps its state. */
export function KitStoryView({ entry, kit, kits, app, info, loc, chrome, actions, error, go, onClearActions }: KitStoryViewProps): ReactNode {
  const [tab, setTab] = useState<Tab>('Preview');
  const view: FrameView = { device: loc.view.device ?? CANVAS_DEVICE, platform: loc.view.platform ?? 'web', theme: loc.view.theme ?? chrome, locale: loc.view.locale ?? info.locales[0] ?? 'en' };
  const base = presetProps(entry, loc.preset);
  const props = { ...base, ...loc.props };
  const here = { kit, story: entry.id, preset: loc.preset, props: loc.props, view: loc.view };
  const replace = { replace: true };
  const code = <CodeView code={storyCode(entry.name, props, entry.controls)} from={entry.from === undefined ? undefined : { name: entry.name, module: entry.from }} />;
  const panel = (t: Tab): { id: string; role: 'tabpanel'; 'aria-labelledby': string; hidden: boolean } => ({ id: `kit-panel-${t}`, role: 'tabpanel', 'aria-labelledby': `kit-tab-${t}`, hidden: tab !== t });
  return (
    <article className="kit-story" aria-label={entry.title}>
      <header className="kit-story__head">
        <p className="kit-crumb">{entry.group}</p>
        <div className="kit-story__title">
          <h1>{entry.title}</h1>
          {kits.length > 1 ? (
            <ToggleGroup label="Kit" items={kits.map((k) => ({ value: k, label: KIT_LABELS[k] }))} value={kit} onChange={(k) => go({ ...here, kit: k === 'solid' ? 'solid' : 'react' })} />
          ) : (
            <span className="kit-badge">{KIT_LABELS[kit]}</span>
          )}
        </div>
        {entry.about ? <p className="kit-story__about">{entry.about}</p> : null}
      </header>
      <TabBar tab={tab} onTab={setTab} />
      <div {...panel('Preview')} className="kit-bench">
        <div className="kit-bench__stage">
          <FrameSwitchers info={info} view={view} onView={(key, value) => go({ ...here, view: { ...loc.view, [key]: value } }, replace)} />
          {error ? <Alert tone="error" title="The story failed">{error}</Alert> : null}
          <KitFrame app={app} story={entry.id} title={entry.title} props={props} view={view} devices={info.devices} box={STAGE} />
          {code}
        </div>
        <KitPanel
          entry={entry}
          loc={loc}
          props={props}
          actions={actions.filter((a) => a.story === entry.id)}
          onPreset={(name) => go({ ...here, preset: name, props: {} }, replace)}
          onProp={(key, value) => go({ ...here, props: changedProps(base, { ...props, [key]: value }) }, replace)}
          onClearActions={onClearActions}
        />
      </div>
      <div {...panel('Variants')}>{tab === 'Variants' ? <GalleryFrame app={app} gallery={`story:${entry.id}`} title={`${entry.title} variants`} view={view} /> : null}</div>
      <div {...panel('Code')}>{code}</div>
      <div {...panel('Props')}>
        <PropsTable controls={entry.controls} />
      </div>
    </article>
  );
}
