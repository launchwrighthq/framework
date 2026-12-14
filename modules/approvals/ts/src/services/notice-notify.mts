// The `notify` channel of the staff notice: one notification of type `approvals.request_new`,
// queued in the transaction that records the recipient. `approvals` does not require `notify`, so
// this file names only the shape of `NotifyService` that it calls.
import type { Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { type NoticeChannel, type RequestNotice, noticeText } from './notices.mts';

export const NOTICE_TYPE = 'approvals.request_new';

const noticeSchema = z.object({
  requestId: z.string(),
  tenantId: z.string(),
  kind: z.string(),
  permission: z.string(),
  orgId: z.string().nullable(),
  requestedBy: z.string(),
  userId: z.string(),
});

const render = (n: RequestNotice) => ({ title: 'New request', text: noticeText(n) });

/** The notification definition of the notice. Its dedupe subject is the request. */
export const requestNoticeNotification = {
  type: NOTICE_TYPE,
  schema: noticeSchema,
  channels: { telegram: render, email: render, 'in-app': render },
  defaults: {},
  digestible: false,
  dedupSubject: (n: RequestNotice) => n.requestId,
  urgent: false,
};

/** What the channel calls of `NotifyService`. */
export interface NoticeNotify {
  register(...defs: Array<typeof requestNoticeNotification>): unknown;
  notify(type: string, payload: RequestNotice, recipients: string[], opts: { tx?: Db; tenantId?: string | null }): Promise<string | null>;
}

/** The channel `notify`. Wire it with `app.get(APPROVAL_NOTICES).use(notifyNoticeChannel(app.get(NOTIFY)))`. */
export function notifyNoticeChannel(notify: NoticeNotify): NoticeChannel {
  notify.register(requestNoticeNotification);
  return {
    name: 'notify',
    async send(n, { tx }) {
      return (await notify.notify(NOTICE_TYPE, n, [n.userId], { tx, tenantId: n.tenantId })) !== null;
    },
  };
}
