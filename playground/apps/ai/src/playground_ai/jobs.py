"""Jobs that the Python worker runs from the job table that TS writes."""

import sqlalchemy as sa
from launchwright.db import session
from launchwright.queue import JobContext, JobDef, PermanentJobError, job
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncEngine

from playground_ai.tables import app_notes, auth_users

GREET = "playground.greet"


class Greet(BaseModel):
    user_id: str


def greet_job(engine: AsyncEngine) -> JobDef:
    """``playground.greet``: read the user with its extension column ``nickname`` and write a
    note for the user's tenant. TS dispatches it; Python handles it."""

    @job(GREET, payload=Greet, max_attempts=3)
    async def greet(p: Greet, ctx: JobContext) -> None:
        async with session(engine) as s:
            user = (
                await s.execute(
                    sa.select(auth_users.c.tenant_id, auth_users.c.nickname).where(
                        auth_users.c.id == p.user_id
                    )
                )
            ).one_or_none()
            if user is None:
                raise PermanentJobError(f"{GREET}: no user {p.user_id}", context={"job": ctx.id})
            await s.execute(
                sa.insert(app_notes).values(
                    tenant_id=user.tenant_id, title=f"hello {user.nickname}"
                )
            )

    return greet
