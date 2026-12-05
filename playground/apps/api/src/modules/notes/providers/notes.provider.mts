import { DB } from '@launchwrighthq/db';
import { provider } from '@launchwrighthq/kernel';
import { OUTBOX } from '@launchwrighthq/queue';
import { chatTranscribed } from '../../../domain/chat/events.mts';
import { noteTranscript } from '../services/transcripts.mts';

/** The notes listener of `chat.transcribed`: the relay runs it after the commit of the Python job. */
export default provider({
  name: 'notes',
  requires: ['db', 'queue'],
  register: () => undefined,
  boot(app) {
    app.get(OUTBOX).on(chatTranscribed, async (event) => void (await noteTranscript(app.get(DB), event)), { name: 'notes.transcript' });
  },
});
