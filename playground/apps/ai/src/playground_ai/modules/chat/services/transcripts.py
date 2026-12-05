"""The transcript of a voice message and the event that tells TS about it. The payload of the
event is ``contracts/events/chat.transcribed.schema.json``."""

from dataclasses import dataclass
from typing import Any

from launchwright.queue import OutboxEvent, write_outbox

TRANSCRIBED = "chat.transcribed"


@dataclass(frozen=True)
class Transcript:
    voice_id: str
    user_id: str
    text: str


def transcribe(voice_id: str, user_id: str) -> Transcript:
    """The transcript of one voice message. The playground has no speech model, so the text
    names the voice id, and a test can match it."""
    return Transcript(voice_id=voice_id, user_id=user_id, text=f"voice message {voice_id}")


async def emit_transcribed(conn: Any, transcript: Transcript, *, tenant_id: str | None) -> str:
    """Write ``chat.transcribed`` in the open transaction of ``conn``. The TS relay gives it to
    the TS listeners after the commit. Return the event id."""
    payload = {
        "voice_id": transcript.voice_id,
        "user_id": transcript.user_id,
        "text": transcript.text,
    }
    return await write_outbox(conn, OutboxEvent(TRANSCRIBED, payload, tenant_id=tenant_id))
