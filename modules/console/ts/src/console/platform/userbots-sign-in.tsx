// The sign-in of a Telegram account in one dialog: phone, code, then the password when the account
// has one. A refusal shows under its field, and a sign-in that is over offers a new start.
import { Input, useLocale } from '@launchwrighthq/ui/react';
import { type ChangeEvent, type ReactNode, useMemo, useState } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { FormDialog } from '../../react/services/form-dialog.tsx';
import { useZodForm, type ZodForm } from '../../react/services/form.tsx';
import type { Translate } from '../../react/services/i18n.mts';
import { type AccountRow, codeOf, refusalText, type SignInAnswer } from './userbots-wire.mts';

type Draft = { label: string; phone: string; code: string; password: string };
const EMPTY: Draft = { label: '', phone: '', code: '', password: '' };
const LABEL_MAX = 64;

type Step =
  | { at: 'phone' }
  | { at: 'code'; loginId: string; phoneHint: string }
  | { at: 'password'; loginId: string; hint: string | null }
  | { at: 'over'; expired: boolean; text: string };

const EXPIRED: ReadonlySet<string> = new Set(['userbots.sign_in.expired', 'userbots.sign_in.code_expired']);
/** After these refusals of the code or the password, the server holds no open sign-in. */
const OVER: ReadonlySet<string> = new Set([...EXPIRED, 'userbots.sign_in.unknown', 'userbots.sign_in.other_account', 'userbots.label.taken']);

const NUMBER = { phone: 1, code: 2, password: 3 } as const;
const SUBMIT = { phone: 'send', code: 'submit', password: 'submit', over: 'restart' } as const;

/** The check of the fields that `step` shows. An account that signs in again keeps its label and its number. */
function schemaOf(step: Step, again: boolean, t: Translate): z.ZodType<Draft> {
  const any = z.string();
  const need = (key: string) => any.trim().min(1, t(`console.userbots.signIn.${key}`));
  const first = step.at === 'phone' && !again;
  return z.object({
    label: first ? need('labelEmpty') : any,
    phone: first ? need('phoneEmpty') : any,
    code: step.at === 'code' ? need('codeEmpty') : any,
    // A password can start or end with a space.
    password: step.at === 'password' ? any.min(1, t('console.userbots.signIn.passwordEmpty')) : any,
  });
}

/** The content of one step. Each step mounts new fields, so its first field takes the focus. */
function StepBody({ step, account, form }: { step: Step; account: AccountRow | null; form: ZodForm<Draft> }): ReactNode {
  const { t } = useConsole();
  const word = (key: string, vars?: Record<string, string>): string => t(`console.userbots.signIn.${key}`, vars);
  // A refusal takes the place of the hint.
  const bind = (field: keyof Draft, hint: string) => ({
    label: word(field),
    hint: form.errors[field] === undefined ? hint : undefined,
    value: form.values[field],
    error: form.errors[field],
    onChange: (e: ChangeEvent<HTMLInputElement>) => form.set(field, e.target.value),
  });
  switch (step.at) {
    case 'over':
      return <p>{step.text}</p>;
    case 'code':
      return (
        <>
          <p>{word('sent', { phone: step.phoneHint })}</p>
          <Input {...bind('code', word('codeHint'))} inputMode="numeric" autoComplete="one-time-code" autoFocus />
        </>
      );
    case 'password':
      return (
        <>
          <p>{word('passwordText')}</p>
          <Input {...bind('password', step.hint === null ? word('passwordNoHint') : word('passwordHint', { hint: step.hint }))} type="password" autoComplete="new-password" autoFocus />
        </>
      );
    case 'phone':
      if (account !== null) return <p>{word('phoneKnown', { phone: account.phoneHint })}</p>;
      return (
        <>
          <Input {...bind('label', word('labelHint'))} maxLength={LABEL_MAX} autoComplete="off" autoFocus />
          <Input {...bind('phone', word('phoneHint'))} type="tel" autoComplete="off" />
        </>
      );
  }
}

/** The field that shows a refusal, or `_` for the line under a step with no field. */
function fieldOf(step: Step, again: boolean, code: string | null): keyof Draft | '_' {
  if (step.at === 'over' || (step.at === 'phone' && again)) return '_';
  if (step.at !== 'phone') return step.at;
  return code === 'userbots.label.taken' ? 'label' : 'phone';
}

export interface SignInDialogProps {
  /** The account that signs in again. Null adds an account. */
  account: AccountRow | null;
  onClose: () => void;
  onDone: (account: AccountRow) => void;
}

/** Mount it to open it: each mount is one sign-in. */
export function SignInDialog({ account, onClose, onDone }: SignInDialogProps): ReactNode {
  const { client, t } = useConsole();
  const locale = useLocale();
  const again = account !== null;
  const [step, setStep] = useState<Step>({ at: 'phone' });
  const [busy, setBusy] = useState(false);
  const schema = useMemo(() => schemaOf(step, again, t), [step, again, t]);
  const form = useZodForm<Draft>(schema, EMPTY);

  const send = (draft: Draft): Promise<SignInAnswer> => {
    if (step.at === 'code') return client.post(`/userbots/sign-in/${step.loginId}/code`, { code: draft.code });
    if (step.at === 'password') return client.post(`/userbots/sign-in/${step.loginId}/password`, { password: draft.password });
    return client.post('/userbots/sign-in', account === null ? { label: draft.label, phone: draft.phone } : { accountId: account.id });
  };
  const show = (answer: SignInAnswer): void => {
    if (answer.next === 'done') onDone(answer.account);
    else if (answer.next === 'code') setStep({ at: 'code', loginId: answer.loginId, phoneHint: answer.phoneHint });
    else setStep({ at: 'password', loginId: answer.loginId, hint: answer.passwordHint });
  };
  const refuse = (err: unknown): void => {
    const code = codeOf(err);
    const text = refusalText(err, t, locale);
    if (step.at !== 'phone' && code !== null && OVER.has(code)) setStep({ at: 'over', expired: EXPIRED.has(code), text });
    else form.serverErrors({ [fieldOf(step, again, code)]: [text] });
  };
  const submit = async (draft: Draft): Promise<void> => {
    if (step.at === 'over') {
      form.set('code', '');
      form.set('password', '');
      setStep({ at: 'phone' });
      return;
    }
    setBusy(true);
    await send(draft).then(show, refuse);
    setBusy(false);
  };

  return (
    <FormDialog
      open
      onClose={onClose}
      title={account === null ? t('console.userbots.add') : t('console.userbots.signIn.again', { label: account.label })}
      description={step.at === 'over' ? t(`console.userbots.signIn.${step.expired ? 'expired' : 'ended'}`) : t('console.userbots.signIn.step', { step: NUMBER[step.at] })}
      form={form}
      onSubmit={submit}
      submitLabel={t(`console.userbots.signIn.${SUBMIT[step.at]}`)}
      busy={busy}
      closeGuard={step.at !== 'over'}
    >
      <StepBody key={step.at} step={step} account={account} form={form} />
    </FormDialog>
  );
}
