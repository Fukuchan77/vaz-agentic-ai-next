"""The hermetic tiers must refuse real model requests (constitution, principle 3)."""

from pydantic_ai import models


def test_real_model_requests_are_refused() -> None:
    """`ALLOW_MODEL_REQUESTS` is off outside the live `tests/local/` lane."""
    assert models.ALLOW_MODEL_REQUESTS is False
