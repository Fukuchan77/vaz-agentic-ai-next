"""Request dependencies for the agent service (spec 016 R10).

`verify_service_key` is the shared-secret gate for the routes that spend money
or CPU (`/eval/*`, `/parse`). It mirrors `services/api`'s `verify_api_key`
(`X-API-Key`, constant-time compare, one 401 for every failure) so callers use
the same convention for both Python lanes. `/healthz` stays open.

Fail closed: with `AGENT_SERVICE_KEY` unset there is no key anyone could present,
so every protected request is a 401 rather than an open door.
"""

from __future__ import annotations

import logging
import secrets
from typing import Annotated

from fastapi import Depends, Header, HTTPException, status

from app.config import Settings, get_settings

logger = logging.getLogger(__name__)


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or missing API key",
        headers={"WWW-Authenticate": "ApiKey"},
    )


def service_key_matches(presented: str | None, settings: Settings) -> bool:
    """True only for a non-empty configured key equal to the presented one.

    Fail closed: no configured key (unset, empty or blank) matches nothing, not
    even an empty header. Shared by `verify_service_key` and the pre-parse
    middleware (`app.middleware`), so both gates agree. Values are never logged.
    """
    configured = settings.agent_service_key
    if configured is None:
        logger.warning("Rejecting request: AGENT_SERVICE_KEY is not configured")
        return False
    # `secrets.compare_digest` raises TypeError on a non-ASCII str, which would
    # turn a malformed header into a 500 instead of the 401 promised here.
    if not presented or not presented.isascii():
        return False
    return secrets.compare_digest(presented, configured.get_secret_value())


def verify_service_key(
    x_api_key: Annotated[str | None, Header()] = None,
    settings: Settings = Depends(get_settings),
) -> None:
    """Reject the request unless `X-API-Key` equals `AGENT_SERVICE_KEY`."""
    if not service_key_matches(x_api_key, settings):
        raise _unauthorized()
