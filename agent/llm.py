"""LLM adapters with one neutral format.

Neutral messages:
  {"role": "user", "content": str}
  {"role": "assistant", "content": str, "tool_calls": [{"id", "name", "args"}]}
  {"role": "tool", "tool_call_id": str, "name": str, "content": str}
chat() returns {"text": str, "tool_calls": [{"id", "name", "args"}]}
"""
import settings as S


class GeminiLLM:
    def __init__(self, model):
        from google import genai
        self.client = genai.Client(api_key=S.GEMINI_API_KEY)
        self.model = model or "gemini-3.5-flash-lite"

    def _convert(self, messages):
        out = []
        for m in messages:
            if m["role"] == "user":
                out.append({"role": "user", "parts": [{"text": m["content"]}]})
            elif m["role"] == "assistant":
                parts = []
                if m.get("content"):
                    parts.append({"text": m["content"]})
                if m.get("tool_calls"):
                    parts.extend({"function_call": {"name": tc["name"], "args": tc["args"]}}
                                 for tc in m["tool_calls"])
                out.append({"role": "model", "parts": parts or [{"text": "(continuing)"}]})
            elif m["role"] == "tool":
                response = {"function_response": {
                    "name": m["name"],
                    "response": {"result": m["content"]},
                }}
                if out and out[-1]["role"] == "user" and "function_response" in out[-1]["parts"][-1]:
                    out[-1]["parts"].append(response)
                else:
                    out.append({"role": "user", "parts": [response]})
        return out

    def chat(self, system, messages, tools):
        from google.genai import types

        declarations = [
            types.FunctionDeclaration(
                name=t["name"],
                description=t["description"],
                parameters=t["parameters"],
            )
            for t in tools
        ]
        config = types.GenerateContentConfig(
            system_instruction=system,
            tools=[types.Tool(function_declarations=declarations)],
        )
        resp = self.client.models.generate_content(
            model=self.model,
            contents=self._convert(messages),
            config=config,
        )
        calls = []
        for index, fc in enumerate(resp.function_calls or []):
            calls.append({
                "id": f"gemini-{index}",
                "name": fc.name,
                "args": dict(fc.args or {}),
            })
        return {"text": (resp.text or "").strip(), "tool_calls": calls}


def make_llm():
    p = S.LLM_PROVIDER.lower()
    if p == "gemini":
        return GeminiLLM(S.LLM_MODEL)
    if p == "mock":
        from mock_llm import MockLLM
        return MockLLM()
    raise ValueError(f"unknown LLM_PROVIDER {p!r} (use gemini or mock)")
