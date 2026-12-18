/** @jsxImportSource react */
// The General tab of the Settings page of the partner console: the language, the time format and
// the time zone of the signed-in person, saved as one preference.
import { ChipPicker, consolePage, FormLayout, FormSection, usePreference, useConsole } from '@launchwrighthq/console/react';
import { Button, Input, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/settings',
  permission: null,
  kinds: ['partner'],
  title: 'Settings',
  description: 'Your language, your time and the devices signed in here.',
  nav: partnerNav('settings', { label: 'General', index: 0 }),
});

/** The preference key of the General tab. */
export const GENERAL_KEY = 'partners.general';

export interface GeneralSettings {
  language: string;
  timeFormat: '24h' | '12h';
  timeZone: string;
}

const isGeneral = (v: unknown): v is GeneralSettings =>
  typeof v === 'object' && v !== null && typeof (v as GeneralSettings).language === 'string' && ((v as GeneralSettings).timeFormat === '24h' || (v as GeneralSettings).timeFormat === '12h') && typeof (v as GeneralSettings).timeZone === 'string';

const ZONE = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/;

function GeneralForm({ saved, onSave }: { saved: GeneralSettings; onSave: (value: GeneralSettings) => void }): ReactNode {
  const [value, setValue] = useState(saved);
  const zoneOk = value.timeZone === '' || ZONE.test(value.timeZone);
  return (
    <FormLayout
      footer={
        <Button onClick={() => onSave(value)} disabled={!zoneOk}>
          Save
        </Button>
      }
    >
      <FormSection title="General" info="These choices hold for you only, on every device." columns={2}>
        <Select label="Language" options={[{ value: 'en', label: 'English' }]} value={value.language} onChange={(e) => setValue({ ...value, language: e.currentTarget.value })} />
        <div className="lw-console-field">
          <span className="lw-console-field-head">Time format</span>
          <ChipPicker
            label="Time format"
            options={[
              { value: '24h', label: '24 hours, 14:05' },
              { value: '12h', label: '12 hours, 2:05 PM' },
            ]}
            value={value.timeFormat}
            onChange={(next) => setValue({ ...value, timeFormat: next === '12h' ? '12h' : '24h' })}
          />
        </div>
        <Input
          label="Time zone"
          hint="An IANA name such as Europe/Lisbon. Empty: the time zone of this browser."
          value={value.timeZone}
          error={zoneOk ? undefined : 'Give an IANA time zone such as Europe/Lisbon.'}
          onChange={(e) => setValue({ ...value, timeZone: e.currentTarget.value.trim() })}
        />
      </FormSection>
    </FormLayout>
  );
}

export default function PartnerSettings(): ReactNode {
  const { toasts } = useConsole();
  const pref = usePreference(GENERAL_KEY, isGeneral);
  if (!pref.ready) return null;
  return (
    <GeneralForm
      saved={pref.value ?? { language: 'en', timeFormat: '24h', timeZone: '' }}
      onSave={(value) => {
        pref.save(value);
        toasts.push({ message: 'The settings are saved.', tone: 'success' });
      }}
    />
  );
}
