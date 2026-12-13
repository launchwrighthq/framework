/** @jsxImportSource react */
// The General tab of the Settings page of the partner console: the language, the time format and
// the time zone of the signed-in person, saved as one preference.
import { consolePage, usePreference, useConsole } from '@launchwrighthq/console/react';
import { Button, Card, Input, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';

export const meta = consolePage({
  path: '/settings',
  permission: null,
  kinds: ['partner'],
  title: 'Settings',
  description: 'Your language, your time and the devices signed in here.',
  section: 'Settings',
  tab: { label: 'General', order: 10 },
  nav: { group: 'setup', label: 'Settings', icon: 'settings', order: 90 },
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
    <Card title="General">
      <Select label="Language" options={[{ value: 'en', label: 'English' }]} value={value.language} onChange={(e) => setValue({ ...value, language: e.currentTarget.value })} />
      <Select
        label="Time format"
        options={[
          { value: '24h', label: '24 hours, 14:05' },
          { value: '12h', label: '12 hours, 2:05 PM' },
        ]}
        value={value.timeFormat}
        onChange={(e) => setValue({ ...value, timeFormat: e.currentTarget.value === '12h' ? '12h' : '24h' })}
      />
      <Input
        label="Time zone"
        hint="An IANA name such as Europe/Lisbon. Empty: the time zone of this browser."
        value={value.timeZone}
        error={zoneOk ? undefined : 'Give an IANA time zone such as Europe/Lisbon.'}
        onChange={(e) => setValue({ ...value, timeZone: e.currentTarget.value.trim() })}
      />
      <Button onClick={() => onSave(value)} disabled={!zoneOk}>
        Save
      </Button>
    </Card>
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
