"""`POST /parse` — structure-preserving document parsing (Req 4.1/4.2).

Accepts a multipart upload: `file` is the document itself (a raw file
part), `use_llamaparse` the accompanying opt-in flag. Both travel as
separate multipart parts (`python-multipart` backs FastAPI's form/file
parsing here); `use_llamaparse` is bound as a plain scalar `Form()` field
rather than the `ParseOptions` model (`app.schemas`, Task 7.1) directly,
because FastAPI embeds a Pydantic Form-model parameter under its own key
(`{"options": {...}}`) once another body-like parameter — here, `File` —
is present on the same route, which would require callers to send an
`options` part as JSON instead of the flat field plan.md's HTTP boundary
table describes.

The route always converts through Docling
(`app.parse.docling.convert_document`/`chunk_document`, Req 4.1's default)
unless `should_use_llamaparse` resolves `True` (flag set + API key
configured). Actual LlamaParse invocation has no implementation in this
phase (`app.parse.docling`'s module docstring), so that branch fails loudly
with `501 Not Implemented` rather than silently falling back to Docling —
a silent fallback there would contradict the caller's explicit opt-in and
configured key. Req 4.2's SHALL ("fall back to Docling with no error") only
covers the *unconfigured* case (flag absent, or no key): that path is
unaffected and still converts through Docling with no error, as before.

Spec 016: the route requires the shared `X-API-Key` (`app.deps.verify_service_key`),
caps the upload at `MAX_UPLOAD_BYTES` (413), and runs the synchronous Docling
work in the threadpool. The `Content-Length` pre-check is a cheap early refusal;
the chunked read is the real bound (a chunked-transfer client sends no length).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool

from app.config import Settings, get_settings
from app.deps import verify_service_key
from app.parse.docling import chunk_document, convert_document, should_use_llamaparse
from app.schemas import ParsedChunk, ParseOptions

router = APIRouter(tags=["parse"], dependencies=[Depends(verify_service_key)])

# Upload ceiling for `/parse` (spec 016 R12, CWE-770). Documents are read fully
# into memory for Docling, so an unbounded upload is an unbounded allocation.
# Generous for real PDFs/Office files; raising it is a reviewed change.
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
_READ_CHUNK_BYTES = 1024 * 1024


def _payload_too_large() -> HTTPException:
    return HTTPException(
        status_code=413,
        detail=f"Uploaded file must not exceed {MAX_UPLOAD_BYTES} bytes",
    )


async def _read_capped(file: UploadFile) -> bytes:
    """Read the upload in chunks, failing with 413 as soon as the cap is crossed."""
    if file.size is not None and file.size > MAX_UPLOAD_BYTES:
        raise _payload_too_large()
    chunks: list[bytes] = []
    received = 0
    while chunk := await file.read(_READ_CHUNK_BYTES):
        received += len(chunk)
        if received > MAX_UPLOAD_BYTES:
            raise _payload_too_large()
        chunks.append(chunk)
    return b"".join(chunks)


def _reject_oversized_request(request: Request) -> None:
    """Refuse a request that declares a body over the cap before multipart parsing spools it."""
    declared = request.headers.get("content-length")
    if (
        declared is not None
        and declared.isdigit()
        and int(declared) > MAX_UPLOAD_BYTES + 1024 * 1024
    ):
        raise _payload_too_large()


@router.post(
    "/parse",
    response_model=list[ParsedChunk],
    dependencies=[Depends(_reject_oversized_request)],
)
async def parse_document(
    file: UploadFile,
    use_llamaparse: Annotated[bool, Form()] = False,
    settings: Settings = Depends(get_settings),
) -> list[ParsedChunk]:
    options = ParseOptions(use_llamaparse=use_llamaparse)
    if should_use_llamaparse(options, settings):
        raise HTTPException(
            status_code=501,
            detail="LlamaParse is configured (use_llamaparse=true + an API key) but not yet "
            "implemented; omit use_llamaparse to parse this document with Docling.",
        )
    content = await _read_capped(file)
    source = file.filename or "untitled"
    # Docling conversion and chunking are synchronous and CPU-bound; running them
    # on the event loop would stall every other request (incl. /healthz) for the
    # whole conversion. The threadpool keeps the loop free.
    dl_doc = await run_in_threadpool(convert_document, filename=source, content=content)
    return await run_in_threadpool(chunk_document, dl_doc, source=source)
