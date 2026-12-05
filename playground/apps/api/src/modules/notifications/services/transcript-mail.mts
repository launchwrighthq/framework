// The mail of a transcript. The Python app has no mail module: it writes `chat.transcribed`, and
// this listener turns the event into one mail outbox row. The dedupe key holds the voice id, so a
// second event of one voice message adds no row.
import type { UserRepository } from '@launchwrighthq/auth';
import type { MailMessage, MailOutbox, OutboxRow } from '@launchwrighthq/mail';
import { type EventEnvelope, PermanentJobError } from '@launchwrighthq/queue';
import type { Transcribed } from '../../../domain/chat/events.mts';

/** The mail outbox kind of a transcript mail. */
export const TRANSCRIPT_MAIL = 'chat.transcribed';

/** The dedupe key of the transcript mail of one voice message. */
export function transcriptMailKey(voiceId: string): string {
  return `${TRANSCRIPT_MAIL}:${voiceId}`;
}

/** The message of a transcript mail row, made at send time. */
export function transcriptMail(row: OutboxRow): MailMessage {
  const { text } = row.payload as { text: string };
  return { to: row.recipient, subject: 'Your voice message is transcribed', text };
}

/**
 * Writes the outbox row of the transcript mail. Gives the row id, or null when the user has no
 * email or a row with the same voice id exists.
 */
export async function mailTranscript(users: UserRepository, outbox: MailOutbox, event: EventEnvelope<Transcribed>): Promise<string | null> {
  const tenantId = event.tenant_id;
  if (tenantId === null) {
    throw new PermanentJobError(`Event ${event.id} chat.transcribed has no tenant, so no mail is written.`, { context: { eventId: event.id } });
  }
  const user = await users.find(tenantId, event.payload.user_id);
  if (user === undefined) {
    throw new PermanentJobError(`Event ${event.id} chat.transcribed names user ${event.payload.user_id}, who is not in tenant ${tenantId}.`, { context: { eventId: event.id } });
  }
  if (user.email === null) return null;
  return outbox.enqueue(TRANSCRIPT_MAIL, { text: event.payload.text }, { recipient: user.email, tenantId, dedupeKey: transcriptMailKey(event.payload.voice_id) });
}
