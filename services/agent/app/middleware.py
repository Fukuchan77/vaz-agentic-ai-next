"""Pre-parse request gate for the protected routes (spec 016 R10/R12).

FastAPI parses the multipart/JSON body *before* it resolves route dependencies
(`request.form()` runs ahead of `solve_dependencies`), so a dependency-level
`X-API-Key` check or `Content-Length` check only runs after an unauthenticated
or oversized body has already been received and spooled. This pure-ASGI
middleware runs first: it refuses an unauthenticated request with 401 and
counts the body bytes as they arrive, answering 413 as soon as the cap is
crossed, so neither costs the service an upload. The per-route dependency and
`_read_capped` stay as defense in depth.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from starlette.responses import JSONResponse

from app.config import get_settings
from app.deps import service_key_matches

if TYPE_CHECKING:
    from starlette.types import ASGIApp, Message, Receive, Scope, Send

# Body ceilings per protected prefix. `/parse`'s is read from the route module at
# request time (its cap is the single source and tests lower it). `/eval/*` bodies
# are JSON bounded by `EvalRequest` (50 x 20,000 chars + 2 x text), so 2 MiB is slack.
_EVAL_BODY_LIMIT = 2 * 1024 * 1024
_MULTIPART_SLACK = 1024 * 1024  # framing around the file part


class _BodyTooLargeError(Exception):
    pass


def _limit_for(path: str) -> int | None:
    if path == "/parse":
        from app.routes import parse as parse_route  # noqa: PLC0415

        return parse_route.MAX_UPLOAD_BYTES + _MULTIPART_SLACK
    if path.startswith("/eval/"):
        return _EVAL_BODY_LIMIT
    return None


class ProtectedRouteGate:
    """401 before reading the body; 413 while reading it."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        limit = _limit_for(scope["path"]) if scope["type"] == "http" else None
        if limit is None:
            await self.app(scope, receive, send)
            return

        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        if not service_key_matches(headers.get("x-api-key"), get_settings()):
            response = JSONResponse(
                {"detail": "Invalid or missing API key"},
                status_code=401,
                headers={"WWW-Authenticate": "ApiKey"},
            )
            await response(scope, receive, send)
            return

        declared = headers.get("content-length")
        if declared is not None and declared.isdigit() and int(declared) > limit:
            await JSONResponse({"detail": "Request body too large"}, status_code=413)(
                scope, receive, send
            )
            return

        received = 0
        too_large = False
        replied = False

        async def counting_receive() -> Message:
            nonlocal received, too_large
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    too_large = True
                    raise _BodyTooLargeError
            return message

        async def tracking_send(message: Message) -> None:
            # FastAPI turns a failure while reading the body into its own 400, so the
            # exception cannot be relied on to reach this middleware: once the cap has
            # been crossed, whatever the app answers is replaced by a 413.
            nonlocal replied
            if not too_large:
                await send(message)
                return
            if not replied:
                replied = True
                await JSONResponse({"detail": "Request body too large"}, status_code=413)(
                    scope, receive, send
                )

        try:
            await self.app(scope, counting_receive, tracking_send)
        except _BodyTooLargeError:
            if not replied:
                await JSONResponse({"detail": "Request body too large"}, status_code=413)(
                    scope, receive, send
                )
