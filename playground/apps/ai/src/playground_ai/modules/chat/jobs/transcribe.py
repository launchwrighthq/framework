"""``playground.transcribe``: TS dispatches it through ``contracts/jobs/kinds/``, and this
handler of the app ``ai`` runs it."""

from launchwright.db import session
from launchwright.queue import JobContext, JobDef, job
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncEngine

from playground_ai.modules.chat.services.transcripts import emit_transcribed, transcribe

TRANSCRIBE = "playground.transcribe"


class Transcribe(BaseModel):
    voice_id: str
    user_id: str


def transcribe_job(engine: AsyncEngine) -> JobDef:
    """The handler of ``playground.transcribe``. It writes ``chat.transcribed`` to the outbox."""

    @job(TRANSCRIBE, payload=Transcribe, max_attempts=3)
    async def run(p: Transcribe, ctx: JobContext) -> None:
        transcript = transcribe(p.voice_id, p.user_id)
        async with session(engine) as s:
            await emit_transcribed(s, transcript, tenant_id=ctx.tenant_id)

    return run
