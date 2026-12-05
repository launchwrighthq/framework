import { ToggleGroup } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { ChipGroup } from './ChipGroup.tsx';
import { deviceLabel } from './fit.mts';
import { Labelled } from './Labelled.tsx';
import type { UiChoices, UiSwitches } from './switches.mts';

export interface SwitchersProps {
  choices: UiChoices;
  switches: UiSwitches;
  onChange(next: Partial<UiSwitches>): void;
}

const MODES = [
  { value: 'grid', label: 'Grid' },
  { value: 'focus', label: 'Focus' },
];
const THEMES = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];
const PLATFORM_LABELS: Record<string, string> = { web: 'Web', telegram: 'Telegram', pwa: 'PWA' };

const items = (values: readonly string[], label: (v: string) => string = (v) => v) => values.map((value) => ({ value, label: label(value) }));

/** The toolbar of the Lab UI: variants, mode, device, platform, theme, locale and state. */
export function Switchers({ choices, switches, onChange }: SwitchersProps): ReactNode {
  const focus = switches.mode === 'focus';
  const deviceItems = items(choices.devices, deviceLabel);
  return (
    <div className="lab-switchers" role="toolbar" aria-label="Switchers">
      <Labelled label="Variants">
        <ChipGroup label="Variants" items={items(choices.variants)} value={switches.variants} onChange={(variants) => onChange({ variants })} />
      </Labelled>
      <Labelled label="Mode">
        <ToggleGroup label="Mode" items={MODES} value={switches.mode} onChange={(mode) => onChange({ mode: mode === 'focus' ? 'focus' : 'grid' })} />
      </Labelled>
      <Labelled label="Device">
        {focus ? (
          <ToggleGroup label="Device" items={deviceItems} value={switches.devices[0] ?? ''} onChange={(d) => onChange({ devices: [d] })} />
        ) : (
          <ChipGroup label="Device" items={deviceItems} value={switches.devices} onChange={(devices) => onChange({ devices })} />
        )}
      </Labelled>
      <Labelled label="Platform">
        <ToggleGroup label="Platform" items={items(choices.platforms, (p) => PLATFORM_LABELS[p] ?? p)} value={switches.platform} onChange={(platform) => onChange({ platform })} />
      </Labelled>
      <Labelled label="Theme">
        <ToggleGroup label="Theme" items={THEMES} value={switches.theme} onChange={(theme) => onChange({ theme: theme === 'dark' ? 'dark' : 'light' })} />
      </Labelled>
      {choices.locales.length > 1 ? (
        <Labelled label="Locale">
          <ToggleGroup label="Locale" items={items(choices.locales)} value={switches.locale} onChange={(locale) => onChange({ locale })} />
        </Labelled>
      ) : null}
      {choices.states.length > 1 ? (
        <Labelled label="State">
          {focus ? (
            <ToggleGroup label="State" items={items(choices.states)} value={switches.states[0] ?? ''} onChange={(s) => onChange({ states: [s] })} />
          ) : (
            <ChipGroup label="State" items={items(choices.states)} value={switches.states} onChange={(states) => onChange({ states })} />
          )}
        </Labelled>
      ) : null}
    </div>
  );
}
