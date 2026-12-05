// The events that the Python module `chat` of apps/ai writes to the queue outbox. The payload
// schema of each event is contracts/events/<name>.schema.json, which both languages read.
import { defineEvent } from '@launchwrighthq/kernel';

/** The payload of `chat.transcribed`: the transcript of one voice message of a user. */
export interface Transcribed {
  voice_id: string;
  user_id: string;
  text: string;
}

export const chatTranscribed = defineEvent<Transcribed>('chat.transcribed');
