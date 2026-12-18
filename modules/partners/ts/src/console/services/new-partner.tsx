/** @jsxImportSource react */
// The New partner dialog: owner, slug, name and, with more than one brand, the brand. The Partners page opens it, and "Make partner" on
// the user page opens it with the owner filled in.
import { useConsole, useTenantSwitch, useWrite } from '@launchwrighthq/console/react';
import { Button, Dialog, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { PartnerView } from '../http/partners.mts';

const SLUG = /^[a-z0-9][a-z0-9-]{1,30}$/;

export const CREATE_REFUSALS = {
  'partners.slug.taken': 'Another partner holds this slug.',
  'partners.owner.taken': 'This account owns a partner already. One owner, one partner.',
  'partners.member.taken': 'This account is a member of a partner. One person belongs to one partner.',
  'partners.account.unknown': 'No active account with that id, email or Telegram id.',
  'partners.account.invalid': 'Send a user id, an email or a numeric Telegram id.',
  'partners.account.handle': 'Send the user id, the email or the numeric Telegram id: a username is known to the bot only.',
};

/**
 * The brand of the partner: the tenant of this console, the default first. Null with one brand,
 * so the dialog and the Settings tab hide the line.
 */
export function useBrandName(): string | null {
  const sw = useTenantSwitch();
  if (!sw.available || sw.tenants.length < 2) return null;
  const index = sw.tenants.findIndex((t) => t.id === sw.current);
  const name = sw.tenants[index]?.name ?? sw.current;
  return index === 0 ? `${name} (default)` : name;
}

export interface NewPartnerDialogProps {
  onClose: () => void;
  onCreated: (partner: PartnerView) => void;
  /** The owner account to fill in, for example a user id. */
  owner?: string;
}

export function NewPartnerDialog({ onClose, onCreated, owner = '' }: NewPartnerDialogProps): ReactNode {
  const { client } = useConsole();
  const brand = useBrandName();
  const [form, setForm] = useState({ owner, slug: '', name: '' });
  const slugBad = form.slug !== '' && !SLUG.test(form.slug);
  const create = useWrite(() => client.post<PartnerView>('/partners', { owner: form.owner.trim(), slug: form.slug, name: form.name.trim() }), {
    refusals: CREATE_REFUSALS,
    done: 'The partner is created.',
    onDone: onCreated,
  });
  const ready = form.owner.trim() !== '' && SLUG.test(form.slug) && form.name.trim() !== '';
  return (
    <Dialog open onClose={onClose} title="New partner" description="The owner holds every permission of the partner.">
      <Input label="Owner account" hint="A user id, an email or a numeric Telegram id." value={form.owner} onChange={(e) => setForm({ ...form, owner: e.currentTarget.value })} />
      <Input
        label="Slug"
        hint="2 to 31 lower case letters, digits or -. It never changes."
        value={form.slug}
        error={slugBad ? 'Use 2 to 31 lower case letters, digits or -, a letter or a digit first.' : undefined}
        onChange={(e) => setForm({ ...form, slug: e.currentTarget.value.trim().toLowerCase() })}
      />
      <Input label="Name" maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })} />
      {brand !== null ? <Input label="Brand" hint="The partner belongs to the brand of this console. Switch the brand in the header." value={brand} disabled readOnly /> : null}
      {create.error ? <p className="lw-console-form-error">{create.error.message}</p> : null}
      <div className="lw-console-actions lw-partners-dialog-actions">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void create.run()} disabled={!ready || create.busy}>
          Create
        </Button>
      </div>
    </Dialog>
  );
}
