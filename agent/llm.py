"""LLM adapters with one neutral format.

Neutral messages:
  {"role": "user", "content": str}
  {"role": "assistant", "content": str, "tool_calls": [{"id", "name", "args"}]}
  {"role": "tool", "tool_call_id": str, "name": str, "content": str}
chat() returns {"text": str, "tool_calls": [{"id", "name", "args"}]}
"""
import json
import time

import settings as S

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
# Sent back when Gemini did not give a thought signature for a tool call.
SKIP_SIGNATURE = {"google": {"thought_signature": "skip_thought_signature_validator"}}
RATE_LIMIT_WAIT_S = 20


class LLMUnavailable(RuntimeError):
    """The model could not be reached; the message is shown in the incident report."""


class GeminiLLM:
    """Gemini through its OpenAI-compatible endpoint, using the `openai` package."""

    def __init__(self, model):
        from openai import OpenAI
        self.model = model or "gemini-2.5-flash"
        self.client = OpenAI(api_key=S.GEMINI_API_KEY or "missing", base_url=GEMINI_BASE_URL,
                             max_retries=0, timeout=60)

    def _convert(self, system, messages):
        out = [{"role": "system", "content": system}]
        for m in messages:
            if m["role"] == "user":
                out.append({"role": "user", "content": m["content"]})
            elif m["role"] == "assistant":
                msg = {"role": "assistant", "content": m.get("content") or None}
                if m.get("tool_calls"):
                    msg["tool_calls"] = [{
                        "id": tc["id"],
                        "type": "function",
                        "function": {"name": tc["name"], "arguments": json.dumps(tc.get("args") or {})},
                        "extra_content": tc.get("extra") or SKIP_SIGNATURE,
                    } for tc in m["tool_calls"]]
                elif not msg["content"]:
                    msg["content"] = "(continuing)"
                out.append(msg)
            elif m["role"] == "tool":
                out.append({"role": "tool", "tool_call_id": m["tool_call_id"], "content": m["content"]})
        return out

    def _create(self, **kw):
        import openai
        try:
            try:
                return self.client.chat.completions.create(**kw)
            except openai.RateLimitError:
                time.sleep(RATE_LIMIT_WAIT_S)  # retry once on 429
                return self.client.chat.completions.create(**kw)
        except openai.RateLimitError as e:
            raise LLMUnavailable(f"Gemini rate limit / quota exceeded (429), still failing after one retry "
                                 f"in {RATE_LIMIT_WAIT_S}s: {e}") from e
        except openai.AuthenticationError as e:
            raise LLMUnavailable(f"Gemini rejected the API key (check GEMINI_API_KEY): {e}") from e
        except openai.APIConnectionError as e:
            raise LLMUnavailable(f"Gemini API unreachable (network / DNS / timeout): {e}") from e
        except openai.APIStatusError as e:
            raise LLMUnavailable(f"Gemini API error {e.status_code} for model {self.model!r}: {e}") from e

    def chat(self, system, messages, tools):
        if not S.GEMINI_API_KEY:
            raise LLMUnavailable("GEMINI_API_KEY is not set. Get a free key from Google AI Studio and put it in .env.")
        resp = self._create(
            model=self.model,
            messages=self._convert(system, messages),
            tools=[{"type": "function", "function": {
                "name": t["name"], "description": t["description"], "parameters": t["parameters"],
            }} for t in tools],
        )
        msg = resp.choices[0].message
        calls = []
        for index, tc in enumerate(msg.tool_calls or []):
            try:
                args = json.loads(tc.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            call = {"id": tc.id or f"gemini-{index}", "name": tc.function.name, "args": args}
            extra = (tc.model_extra or {}).get("extra_content")
            if extra:
                call["extra"] = extra
            calls.append(call)
        return {"text": (msg.content or "").strip(), "tool_calls": calls}


def make_llm():
    p = S.LLM_PROVIDER.lower()
    if p == "gemini":
        return GeminiLLM(S.GEMINI_MODEL)
    if p == "mock":
        from mock_llm import MockLLM
        return MockLLM()
    raise ValueError(f"unknown LLM_PROVIDER {p!r} (use gemini or mock)")
