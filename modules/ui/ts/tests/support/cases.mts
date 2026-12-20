// The data that the Solid and the React fixtures share.

export const CASE_DATA = {
  /** Kit words in another language, for the KitProvider text case. */
  text: { cancel: 'Abbrechen', ok: 'Gut', typeToConfirm: (phrase: string) => `${phrase} eingeben` },
  plans: [
    { value: 'free', label: 'Free' },
    { value: 'pro', label: 'Pro' },
    { value: 'team', label: 'Team', disabled: true },
  ],
  tabs: [
    { id: 'general', label: 'General' },
    { id: 'billing', label: 'Billing', disabled: true },
    { id: 'team', label: 'Team' },
  ],
  menu: [
    { id: 'copy', label: 'Copy' },
    { id: 'paste', label: 'Paste', disabled: true },
    { id: 'delete', label: 'Delete' },
  ],
  cities: [
    { value: 'zrh', label: 'Zürich' },
    { value: 'ber', label: 'Berlin', keywords: ['Germany'] },
    { value: 'bar', label: 'Barcelona', disabled: true },
    { value: 'bud', label: 'Budapest' },
  ],
  views: [
    { value: 'day', label: 'Day' },
    { value: 'week', label: 'Week' },
  ],
  events: [
    { id: 'e1', at: '2026-11-13T09:00:00Z', title: 'Created', tone: 'info' as const },
    { id: 'e2', at: '2026-11-13T10:00:00Z', title: 'Paid', body: 'Card ending 4242', tone: 'success' as const },
  ],
  /** The clock of the relative time case: 5 minutes after `at`. */
  at: '2026-11-13T11:55:00Z',
  now: Date.parse('2026-11-13T12:00:00Z'),
  /** The text of the QR code case. */
  qr: 'otpauth://totp/Example:ada@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example',
  /** The text that the confirm phrase case asks for. */
  phrase: 'delete lw_key',
};

/** The ids of the menu items that the fixtures chose, in order. Tests clear it. */
export const log: string[] = [];

/** The answer of the close guard of the guard cases. A test sets it before it closes. */
export const closeGuard: { answer: () => boolean | Promise<boolean> } = { answer: () => true };
