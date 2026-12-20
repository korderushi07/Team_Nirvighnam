"""Small server-side client for Olostep's Answers and Scrapes APIs."""

import requests

from project_guards import probe_url_problem
import settings as S

API_BASE = "https://api.olostep.com/v1"
CREDITS_URL = "https://api.olostep.com/user/credits/info"
TIMEOUT_SECONDS = 10
MAX_STRING = 500


def _failure(error):
    return {"ok": False, "error": error, "data": None, "sources": []}


def _cap(value, depth=0):
    if isinstance(value, str):
        return value[:MAX_STRING]
    if isinstance(value, list):
        return [_cap(item, depth + 1) for item in value[:50]]
    if isinstance(value, dict):
        if depth >= 8:
            return {}
        return {str(key)[:MAX_STRING]: _cap(item, depth + 1) for key, item in list(value.items())[:50]}
    return value


def _post(endpoint, payload):
    api_key = S.OLOSTEP_API_KEY
    if not api_key:
        return _failure("not configured")
    try:
        response = requests.post(
            f"{API_BASE}/{endpoint}",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json=payload,
            timeout=TIMEOUT_SECONDS,
        )
        if not 200 <= response.status_code < 300:
            return _failure(f"HTTP {response.status_code}")
        body = response.json()
    except Exception as exc:  # noqa: BLE001
        return _failure(type(exc).__name__)
    if not isinstance(body, dict):
        return _failure("invalid response")
    return {"ok": True, "data": body, "sources": []}


def answer(question):
    if not isinstance(question, str):
        return _failure("question must be text")
    response = _post("answers", {"task": question[:MAX_STRING]})
    if not response["ok"]:
        return response
    body = response["data"]
    result = body.get("result")
    if isinstance(result, dict):
        data = result.get("result")
        if data is None:
            data = result.get("json_content")
        sources = result.get("sources", [])
    else:
        data = result if result is not None else body.get("answer")
        sources = body.get("sources", [])
    if data is None:
        data = ""
    if not isinstance(sources, list):
        sources = []
    return {
        "ok": True,
        "data": _cap(data),
        "sources": [source[:MAX_STRING] for source in sources if isinstance(source, str)][:10],
    }


def scrape(url):
    if not isinstance(url, str):
        return _failure("url must be text")
    if not S.OLOSTEP_API_KEY:
        return _failure("not configured")
    url = url[:MAX_STRING]
    problem = probe_url_problem(url)
    if problem:
        return _failure(f"URL is not allowed: {problem}")
    response = _post("scrapes", {"url_to_scrape": url, "formats": ["markdown"]})
    if not response["ok"]:
        return response
    body = response["data"]
    result = body.get("result")
    markdown = result.get("markdown_content") if isinstance(result, dict) else body.get("markdown_content")
    if not isinstance(markdown, str):
        return _failure("markdown content unavailable")
    markdown = markdown[:1500]
    chunks = [markdown[index:index + MAX_STRING] for index in range(0, len(markdown), MAX_STRING)]
    return {"ok": True, "data": chunks, "sources": [url]}


def check():
    api_key = S.OLOSTEP_API_KEY
    if not api_key:
        return False
    try:
        response = requests.get(
            CREDITS_URL,
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=TIMEOUT_SECONDS,
        )
        return 200 <= response.status_code < 300
    except Exception:  # noqa: BLE001
        return False
