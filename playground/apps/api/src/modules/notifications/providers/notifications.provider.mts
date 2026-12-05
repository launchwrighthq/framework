import { USERS } from '@launchwrighthq/auth';
import { provider } from '@launchwrighthq/kernel';
import { MAIL } from '@launchwrighthq/mail';
import { OUTBOX } from '@launchwrighthq/queue';
import { chatTranscribed } from '../../../domain/chat/events.mts';
import { mailTranscript, TRANSCRIPT_MAIL, transcriptMail } from '../services/transcript-mail.mts';

/** The mail kinds of the notifications and the listener that writes the transcript mail rows. */
export default provider({
  name: 'notifications',
  requires: ['auth', 'mail', 'queue'],
  register: () => undefined,
  boot(app) {
    const mail = app.get(MAIL);
    mail.outbox.define(TRANSCRIPT_MAIL, transcriptMail);
    app.get(OUTBOX).on(chatTranscribed, async (event) => void (await mailTranscript(app.get(USERS), mail.outbox, event)), { name: 'notifications.transcript_mail' });
  },
});
