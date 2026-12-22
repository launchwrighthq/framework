// The own limits of one Telegram account: lookups and other calls per day, and the gap.
import { type ReactNode, useMemo } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { useWrite } from '../../react/services/data.mts';
import { FormDialog } from '../../react/services/form-dialog.tsx';
import { useZodForm } from '../../react/services/form.tsx';
import type { TypedField } from '../../react/services/json-editor.tsx';
import { ZodFields } from '../shared/zod-fields.tsx';
import type { AccountList, AccountRow, Limits } from './userbots-wire.mts';

/** The bounds of the endpoint: calls per day, and seconds. */
const PER_DAY_MAX = 100_000;
const GAP_MAX = 600;

type Draft = Limits & Record<string, unknown>;

export interface LimitsDialogProps {
  account: AccountRow;
  defaults: AccountList['defaults'];
  onClose: () => void;
  onSaved: () => void;
}

/** Mount it to open it. An empty field sends null, and the account takes the default again. */
export function LimitsDialog({ account, defaults, onClose, onSaved }: LimitsDialogProps): ReactNode {
  const { client, t } = useConsole();
  const schema = useMemo(() => {
    const upTo = (max: number) => {
      const text = t('console.userbots.limits.invalid', { max });
      return z.number(text).int(text).min(0, text).max(max, text).nullable();
    };
    return z.object({ lookupsPerDay: upTo(PER_DAY_MAX), callsPerDay: upTo(PER_DAY_MAX), gapSeconds: upTo(GAP_MAX) });
  }, [t]);
  const form = useZodForm<Draft>(schema, { ...account.limits });
  const save = useWrite((limits: Draft) => client.request<AccountRow>('PATCH', `/userbots/${account.id}`, { body: limits }), { onDone: onSaved });
  const field = (key: keyof Limits, label: string, max: number): TypedField => ({
    key,
    label: t(`console.userbots.limits.${label}`),
    kind: 'number',
    hint: t('console.userbots.limits.default', { value: defaults[key] }),
    min: 0,
    max,
    step: 1,
  });
  return (
    <FormDialog
      open
      onClose={onClose}
      title={t('console.userbots.limitsTitle', { label: account.label })}
      description={t('console.userbots.limitsText')}
      form={form}
      busy={save.busy}
      onSubmit={(limits) => save.run(limits)}
    >
      <ZodFields form={form} fields={[field('lookupsPerDay', 'lookups', PER_DAY_MAX), field('callsPerDay', 'calls', PER_DAY_MAX), field('gapSeconds', 'gap', GAP_MAX)]} />
    </FormDialog>
  );
}
