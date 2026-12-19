"""LLM adapters with one neutral format.

Neutral messages:
  {"role": "user", "content": str}
  {"role": "assistant", "content": str, "tool_calls": [{"id", "name", "args"}]}
  {"role": "tool", "tool_call_id": str, "name": str, "content": str}
chat() returns {"text": str, "tool_calls": [{"id", "name", "args"}]}
"""
import itertools
import json
import re
import threading
import time

import settings as S

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
# Sent back when Gemini did not give a thought signature for a tool call.
SKIP_SIGNATURE = {"google": {"thought_signature": "skip_thought_signature_validator"}}
RATE_LIMIT_RETRIES = 4
RATE_LIMIT_BACKOFF_S = 5       # 5, 10, 20, 40 s when the server gives no Retry-After
RATE_LIMIT_MAX_WAIT_S = 60
RETRY_STATUS = {429, 500, 502, 503, 504}
MIN_CALL_SPACING_S = 4         # keeps a normal incident under the per-minute limit

_last_call_ts = 0.0
_call_lock = threading.Lock()
_call_ids = itertools.count(1)


def _space_calls():
    """Block until at least MIN_CALL_SPACING_S has passed since the previous LLM call."""
    global _last_call_ts
    with _call_lock:
        wait = _last_call_ts + MIN_CALL_SPACING_S - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        _last_call_ts = time.monotonic()


def _rate_limit_wait(err, attempt):
    """Seconds to wait before retry k: Retry-After header (or Google's 'retry in Ns' hint), else 5/10/20/40 s."""
    hint = None
    try:
        hint = float(err.response.headers.get("retry-after"))
    except (AttributeError, TypeError, ValueError):
        pass
    if hint is None:
        m = (re.search(r"retry in ([\d.]+)\s*s", str(err), re.I)
             or re.search(r"retryDelay['\"]?\s*:\s*['\"]([\d.]+)s", str(err)))
        if m:
            hint = float(m.group(1))
    if hint is None:
        hint = RATE_LIMIT_BACKOFF_S * 2 ** (attempt - 1)
    return max(1.0, min(hint, RATE_LIMIT_MAX_WAIT_S))


class LLMUnavailable(RuntimeError):
    """The model could not be reached; the message is shown in the incident report."""


def _err_text(e):
    """The server's own explanation: e.body, else the raw response text (first 300 chars)."""
    body = getattr(e, "body", None)
    if not body:
        body = getattr(getattr(e, "response", None), "text", "") or str(e)
    return str(body)[:300]


def _retryable(e):
    """'429' / '503' / 'timeout' for errors worth retrying, else None."""
    import openai
    if isinstance(e, openai.APITimeoutError):
        return "timeout"
    if isinstance(e, openai.APIStatusError) and e.status_code in RETRY_STATUS:
        return str(e.status_code)
    return None


class GeminiLLM:
    """Gemini through its OpenAI-compatible endpoint, using the `openai` package."""

    def __init__(self, model):
        from openai import OpenAI
        self.model = model or "gemini-2.5-flash"
        self.client = OpenAI(api_key=S.GEMINI_API_KEY or "missing", base_url=GEMINI_BASE_URL,
                             max_retries=0, timeout=60)
        self.on_wait = None  # callback(str): the loop turns retry waits into timeline events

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
                tool_msg = {"role": "tool", "tool_call_id": m["tool_call_id"], "content": m["content"]}
                if m.get("name"):
                    tool_msg["name"] = m.get("name")
                out.append(tool_msg)
        return out

    def _wait_event(self, msg):
        if self.on_wait:
            try:
                self.on_wait(msg)
            except Exception:  # noqa: BLE001
                pass

    def _create(self, **kw):
        import openai
        try:
            for attempt in range(1, RATE_LIMIT_RETRIES + 1):
                _space_calls()
                try:
                    return self.client.chat.completions.create(**kw)
                except openai.APIError as e:
                    kind = _retryable(e)
                    if not kind:
                        raise
                    wait = _rate_limit_wait(e, attempt)
                    what = "rate-limited (429)" if kind == "429" else f"unavailable ({kind})"
                    self._wait_event(f"LLM {what}, waiting {wait:.0f}s (retry {attempt}/{RATE_LIMIT_RETRIES})")
                    time.sleep(wait)
            _space_calls()
            return self.client.chat.completions.create(**kw)  # last try; an error here is final
        except openai.RateLimitError as e:
            raise LLMUnavailable(f"Gemini rate limit / quota exceeded (429), still failing after "
                                 f"{RATE_LIMIT_RETRIES} retries: {_err_text(e)}") from e
        except openai.AuthenticationError as e:
            raise LLMUnavailable(f"Gemini rejected the API key (check GEMINI_API_KEY): {_err_text(e)}") from e
        except openai.APITimeoutError as e:
            raise LLMUnavailable(f"Gemini API timed out, still failing after {RATE_LIMIT_RETRIES} retries") from e
        except openai.APIConnectionError as e:
            raise LLMUnavailable(f"Gemini API unreachable (network / DNS): {e}") from e
        except openai.APIStatusError as e:
            tail = f", still failing after {RATE_LIMIT_RETRIES} retries" if e.status_code in RETRY_STATUS else ""
            raise LLMUnavailable(f"Gemini API error {e.status_code} for model {self.model!r}{tail}: {_err_text(e)}") from e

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
        if not getattr(resp, "choices", None):
            raise LLMUnavailable("empty response")
        msg = resp.choices[0].message
        calls = []
        for tc in msg.tool_calls or []:
            try:
                args = json.loads(tc.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            call = {"id": tc.id or f"call-{next(_call_ids)}", "name": tc.function.name, "args": args}
            extra = (tc.model_extra or {}).get("extra_content")
            if extra:
                call["extra"] = extra
            calls.append(call)
        return {"text": (msg.content or "").strip(), "tool_calls": calls}

    def ping(self):
        """1-token startup check of key + model. Returns (ok, error_text); never raises."""
        import openai
        if not S.GEMINI_API_KEY:
            return False, "GEMINI_API_KEY is not set. Get a free key from Google AI Studio and put it in .env."
        try:
            _space_calls()
            self.client.chat.completions.create(model=self.model, max_tokens=1,
                                                messages=[{"role": "user", "content": "ping"}])
            return True, None
        except openai.APIStatusError as e:
            body = e.body if e.body else getattr(e.response, "text", "")
            return False, f"HTTP {e.status_code} for model {self.model!r}: {str(body)[:300]}"
        except Exception as e:  # noqa: BLE001
            return False, f"{type(e).__name__}: {str(e)[:300]}"


def make_llm():
    p = S.LLM_PROVIDER.lower()
    if p == "gemini":
        return GeminiLLM(S.GEMINI_MODEL)
    if p == "mock":
        from mock_llm import MockLLM
        return MockLLM()
    raise ValueError(f"unknown LLM_PROVIDER {p!r} (use gemini or mock)")
