"""Request kwargs and usage accounting for the three AI providers.

SDK clients are replaced by fakes that capture the kwargs; nothing touches
the network.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from app.services.ai.pricing import (
    CACHE_READ_MULTIPLIER,
    CACHE_WRITE_MULTIPLIER,
    estimate_cost_usd,
)
from app.services.ai.providers.openai import OPENAI_REASONING_HEADROOM

# --- OpenAI ------------------------------------------------------------


def _openai_provider(model: str, captured: dict[str, Any]):
    from app.services.ai.providers.openai import OpenAIProvider

    async def create(**kwargs: Any) -> Any:
        captured.update(kwargs)
        return SimpleNamespace(
            id="r1",
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(content="ok", tool_calls=None),
                    finish_reason="stop",
                )
            ],
            usage=SimpleNamespace(prompt_tokens=3, completion_tokens=4),
        )

    provider = OpenAIProvider(api_key="k", model=model)
    provider._client = SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=create))
    )
    return provider


@pytest.mark.asyncio
@pytest.mark.parametrize("model", ["gpt-5.5", "o4-mini", "o3", "o1"])
async def test_openai_reasoning_model_kwargs(model: str) -> None:
    captured: dict[str, Any] = {}
    provider = _openai_provider(model, captured)
    await provider.call(system="s", prompt="p", max_tokens=500)
    assert captured["max_completion_tokens"] == 500 + OPENAI_REASONING_HEADROOM
    assert captured["reasoning_effort"] == "low"
    assert "max_tokens" not in captured
    assert "temperature" not in captured


@pytest.mark.parametrize(
    ("model", "expected"),
    [
        ("gpt-5.5", {"max_completion_tokens": 2048 + 8192, "reasoning_effort": "low"}),
        ("o3-mini", {"max_completion_tokens": 2048 + 8192, "reasoning_effort": "low"}),
        ("gpt-4o", {"max_completion_tokens": 2048, "temperature": 0.2}),
    ],
)
def test_openai_sampling_kwargs(model: str, expected: dict[str, Any]) -> None:
    from app.services.ai.providers.openai import _sampling_kwargs

    assert _sampling_kwargs(model, 2048, 0.2) == expected


@pytest.mark.asyncio
async def test_openai_classic_model_kwargs() -> None:
    captured: dict[str, Any] = {}
    provider = _openai_provider("gpt-4o", captured)
    await provider.call(system="s", prompt="p", max_tokens=500, temperature=0.3)
    assert captured["max_completion_tokens"] == 500
    assert captured["temperature"] == 0.3
    assert "max_tokens" not in captured


@pytest.mark.asyncio
async def test_openai_stream_reasoning_model_kwargs() -> None:
    from app.services.ai.providers.openai import OpenAIProvider

    captured: dict[str, Any] = {}

    async def _events():
        yield SimpleNamespace(
            choices=[], usage=SimpleNamespace(prompt_tokens=1, completion_tokens=2)
        )

    async def create(**kwargs: Any) -> Any:
        captured.update(kwargs)
        return _events()

    provider = OpenAIProvider(api_key="k", model="gpt-5.5")
    provider._client = SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=create))
    )
    chunks = [c async for c in provider.stream_call(system="s", prompt="p", max_tokens=64)]
    assert chunks
    assert captured["max_completion_tokens"] == 64 + OPENAI_REASONING_HEADROOM
    assert captured["reasoning_effort"] == "low"
    assert "max_tokens" not in captured
    assert "temperature" not in captured


# --- Anthropic ---------------------------------------------------------


@pytest.mark.asyncio
async def test_anthropic_usage_counts_cache_tokens() -> None:
    from app.services.ai.providers.anthropic import AnthropicProvider

    async def create(**kwargs: Any) -> Any:
        return SimpleNamespace(
            id="m1",
            stop_reason="end_turn",
            content=[SimpleNamespace(type="text", text="hi")],
            usage=SimpleNamespace(
                input_tokens=1_000_000,
                output_tokens=0,
                cache_read_input_tokens=9000,
                cache_creation_input_tokens=1000,
            ),
        )

    provider = AnthropicProvider(api_key="k", model="claude-opus-4-7")
    provider._client = SimpleNamespace(messages=SimpleNamespace(create=create))
    completion = await provider.call(system="s", prompt="p")
    usage = completion.usage
    assert usage.prompt_tokens == 1_000_000
    assert usage.cache_read_tokens == 9000
    assert usage.cache_write_tokens == 1000

    cost = estimate_cost_usd(
        provider="anthropic",
        model="claude-opus-4-7",
        prompt_tokens=usage.prompt_tokens,
        completion_tokens=usage.completion_tokens,
        cache_read_tokens=usage.cache_read_tokens,
        cache_write_tokens=usage.cache_write_tokens,
    )
    in_rate = 5.00
    expected = (
        1_000_000 * in_rate
        + 9000 * in_rate * CACHE_READ_MULTIPLIER
        + 1000 * in_rate * CACHE_WRITE_MULTIPLIER
    ) / 1_000_000
    assert cost == pytest.approx(expected)


@pytest.mark.asyncio
async def test_anthropic_usage_missing_cache_fields_default_to_zero() -> None:
    from app.services.ai.providers.anthropic import AnthropicProvider

    async def create(**kwargs: Any) -> Any:
        return SimpleNamespace(
            id="m1",
            stop_reason="end_turn",
            content=[SimpleNamespace(type="text", text="hi")],
            usage=SimpleNamespace(
                input_tokens=5,
                output_tokens=6,
                cache_read_input_tokens=None,
                cache_creation_input_tokens=None,
            ),
        )

    provider = AnthropicProvider(api_key="k", model="claude-opus-4-7")
    provider._client = SimpleNamespace(messages=SimpleNamespace(create=create))
    usage = (await provider.call(system="s", prompt="p")).usage
    assert (usage.cache_read_tokens, usage.cache_write_tokens) == (0, 0)


# --- Gemini ------------------------------------------------------------


def _gemini_provider(model: str, captured: dict[str, Any], *, thoughts: int | None = None):
    from google.genai import types as gtypes

    from app.services.ai.providers.gemini import GeminiProvider

    async def generate_content(**kwargs: Any) -> Any:
        captured.update(kwargs)
        part = SimpleNamespace(text="ok", function_call=None)
        return SimpleNamespace(
            candidates=[SimpleNamespace(content=SimpleNamespace(parts=[part]))],
            usage_metadata=SimpleNamespace(
                prompt_token_count=10,
                candidates_token_count=20,
                thoughts_token_count=thoughts,
            ),
        )

    provider = GeminiProvider(api_key="k", model=model)
    provider._client = SimpleNamespace(
        aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    )
    provider._gtypes = gtypes
    return provider


@pytest.mark.asyncio
async def test_gemini_thinking_budget_and_thought_tokens() -> None:
    from app.services.ai.providers.gemini import GEMINI_PRO_THINKING_BUDGET

    captured: dict[str, Any] = {}
    provider = _gemini_provider("gemini-2.5-pro", captured, thoughts=700)
    completion = await provider.call(system="s", prompt="p", max_tokens=2048)
    config = captured["config"]
    budget = config.thinking_config.thinking_budget
    assert budget == GEMINI_PRO_THINKING_BUDGET
    assert budget > 0
    assert config.max_output_tokens >= budget + 2048
    # Thought tokens are billed as output.
    assert completion.usage.completion_tokens == 20 + 700
    assert completion.usage.prompt_tokens == 10


@pytest.mark.asyncio
async def test_gemini_flash_kwargs_valid() -> None:
    from google.genai import types as gtypes

    captured: dict[str, Any] = {}
    provider = _gemini_provider("gemini-2.5-flash", captured)
    await provider.call(system="s", prompt="p", max_tokens=2048)
    config = captured["config"]
    # The real SDK type accepted the kwargs.
    assert isinstance(config, gtypes.GenerateContentConfig)
    assert isinstance(config.thinking_config, gtypes.ThinkingConfig)
    assert config.thinking_config.thinking_budget is not None
    assert config.thinking_config.thinking_budget <= config.max_output_tokens
    assert config.max_output_tokens >= 2048


@pytest.mark.asyncio
async def test_gemini_no_thinking_config_for_other_families() -> None:
    captured: dict[str, Any] = {}
    provider = _gemini_provider("gemini-3.1-pro-preview", captured)
    await provider.call(system="s", prompt="p", max_tokens=2048)
    assert captured["config"].thinking_config is None
    assert captured["config"].max_output_tokens == 2048
