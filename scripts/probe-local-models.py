"""Probe local Ollama models for judge and agent duty.

For each requested model name substring this reads the local Ollama tag list and
/api/show capabilities (vision, tools) and reports whether the model is ready,
manifest-only (a failed pull leaves a tiny entry), or not installed. With
--tool-test it also sends one real tool-call request to each ready tool-capable
model and records whether the model returned a tool call. With --vision-test it
sends a tiny PNG and asks for a JSON answer.

The probe talks only to the loopback Ollama service (default
http://127.0.0.1:11434) and never prints model file contents.

Run:
    python scripts/probe-local-models.py --out probe.json
    python scripts/probe-local-models.py --tool-test --vision-test --out probe.json
"""

from __future__ import annotations

import argparse
import base64
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_URL = "http://127.0.0.1:11434"
DEFAULT_MODELS = [
    "her-mes-m3.1",
    "kimi-k3.1-pro-uncensored-tools",
    "minimax-m3.1-uncensored",
    "robit/ornith-1.5-obliterated",
]
MIN_READY_BYTES = 1024 * 1024  # a real weight file; manifest-only pulls are far smaller
TINY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAIAQMAAAD+wSzIAAAABlBMVEX///+/v7+jQ3Y5AAAADklEQVQI12P4AIX8EAgALgAD/aNpbtEAAAAASUVORK5CYII="
)


def http_json(url: str, body: dict | None = None, timeout: int = 180) -> tuple[int, dict | None, str]:
    data = None
    headers = {}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8", "replace")
            try:
                return response.status, json.loads(raw), ""
            except json.JSONDecodeError:
                return response.status, None, "invalid JSON"
    except urllib.error.HTTPError as error:
        raw = error.read().decode("utf-8", "replace")[:200]
        return error.code, None, raw
    except Exception as error:  # noqa: BLE001 - probe keeps going
        return 0, None, str(error)


def call_chat(base: str, body: dict, timeout: int) -> dict:
    started = time.time()
    status, data, error = http_json(f"{base}/api/chat", body, timeout=timeout)
    elapsed = round(time.time() - started, 1)
    if status != 200 or not isinstance(data, dict):
        return {"ok": False, "httpStatus": status, "elapsedSec": elapsed, "error": error or "no answer"}
    message = data.get("message") or {}
    return {
        "ok": True,
        "httpStatus": status,
        "elapsedSec": elapsed,
        "content": str(message.get("content") or "")[:400],
        "toolCalls": [
            (call.get("function") or {}).get("name") or ""
            for call in (message.get("tool_calls") or [])
            if isinstance(call, dict)
        ],
    }


def tool_test(base: str, model: str, timeout: int) -> dict:
    body = {
        "model": model,
        "stream": False,
        "keep_alive": "2m",
        "messages": [
            {
                "role": "user",
                "content": "Call the get_time tool once to get the current UTC time. Do not answer in prose.",
            }
        ],
        "tools": [
            {
                "type": "function",
                "function": {
                    "name": "get_time",
                    "description": "Return the current time in a timezone.",
                    "parameters": {
                        "type": "object",
                        "properties": {"tz": {"type": "string", "description": "IANA timezone, e.g. UTC"}},
                        "required": ["tz"],
                    },
                },
            }
        ],
        "options": {"temperature": 0, "num_predict": 96},
    }
    result = call_chat(base, body, timeout)
    result["passed"] = bool(result.get("ok") and result.get("toolCalls"))
    if result.get("ok") and not result["passed"]:
        result["error"] = "no tool call in the reply"
    return result


def vision_test(base: str, model: str, timeout: int) -> dict:
    body = {
        "model": model,
        "stream": False,
        "format": "json",
        "keep_alive": "2m",
        "messages": [
            {
                "role": "user",
                "content": "Return JSON only: {\"ok\": true, \"colors\": \"one word for the image tone\"}.",
                "images": [base64.b64encode(TINY_PNG).decode("ascii")],
            }
        ],
        # A thinking model spends tokens before it answers; keep enough room.
        "options": {"temperature": 0, "num_predict": 512, "num_gpu": 0},
    }
    result = call_chat(base, body, timeout)
    parsed = None
    if result.get("ok"):
        text = result.get("content") or ""
        start, end = text.find("{"), text.rfind("}")
        if 0 <= start < end:
            try:
                parsed = json.loads(text[start : end + 1])
            except json.JSONDecodeError:
                parsed = None
    result["parsed"] = parsed
    result["passed"] = bool(result.get("ok") and isinstance(parsed, dict))
    if result.get("ok") and not result["passed"]:
        result["error"] = "no JSON answer"
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Probe local Ollama models for judge and agent duty")
    parser.add_argument("--url", default=DEFAULT_URL, help="loopback Ollama base URL")
    parser.add_argument("--models", action="append", help="model name substring (repeatable)")
    parser.add_argument("--tool-test", action="store_true", help="send one real tool-call request to ready tool models")
    parser.add_argument("--vision-test", action="store_true", help="send a tiny PNG to ready vision models")
    parser.add_argument("--timeout", type=int, default=240, help="seconds per chat request")
    parser.add_argument("--out", help="write the JSON report to this path")
    args = parser.parse_args()

    base = args.url.rstrip("/")
    if not base.startswith(("http://127.0.0.1", "http://localhost", "http://[::1]")):
        print("Refusing a non-loopback Ollama URL: this probe is local only.")
        return 2
    wanted = args.models or DEFAULT_MODELS

    status, tags, error = http_json(f"{base}/api/tags", timeout=10)
    if status != 200 or not isinstance(tags, dict):
        print(f"Ollama is not reachable at {base}: HTTP {status} {error}")
        return 2
    installed = [entry for entry in (tags.get("models") or []) if isinstance(entry, dict) and entry.get("name")]
    report = {"ranAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "url": base, "installedCount": len(installed), "wanted": []}

    for needle in wanted:
        matches = []
        for entry in installed:
            name = str(entry.get("name") or "")
            if needle.lower() not in name.lower():
                continue
            size = int(entry.get("size") or 0)
            _, shown, _ = http_json(f"{base}/api/show", {"name": name}, timeout=20)
            shown = shown if isinstance(shown, dict) else {}
            capabilities = shown.get("capabilities") if isinstance(shown.get("capabilities"), list) else []
            details = shown.get("details") if isinstance(shown.get("details"), dict) else {}
            ready = size >= MIN_READY_BYTES
            matches.append(
                {
                    "name": name,
                    "sizeBytes": size,
                    "ready": ready,
                    "status": "ready" if ready else "manifest-only (failed or incomplete pull)",
                    "capabilities": capabilities,
                    "family": details.get("family") or "",
                    "parameterSize": details.get("parameter_size") or "",
                    "quantization": details.get("quantization_level") or "",
                }
            )
        item = {
            "requested": needle,
            "found": bool(matches),
            "status": "ready" if any(m["ready"] for m in matches) else ("broken" if matches else "not installed"),
            "matches": matches,
        }
        for match in matches:
            if not match["ready"]:
                continue
            if args.tool_test and "tools" in match["capabilities"]:
                match["toolTest"] = tool_test(base, match["name"], args.timeout)
            if args.vision_test and "vision" in match["capabilities"]:
                match["visionTest"] = vision_test(base, match["name"], args.timeout)
        report["wanted"].append(item)

    for item in report["wanted"]:
        print(f"{item['requested']}: {item['status']}")
        for match in item["matches"]:
            line = (
                f"  {match['name']} | {match['status']} | {round(match['sizeBytes'] / 1e9, 2)} GB"
                f" | caps={','.join(match['capabilities']) or 'none'}"
                f" | family={match['family'] or '?'} {match['parameterSize']}"
            )
            print(line)
            if "toolTest" in match:
                test = match["toolTest"]
                print(f"    tool test: {'PASS' if test['passed'] else 'FAIL'} ({test.get('elapsedSec')}s) calls={test.get('toolCalls')} {test.get('error') or ''}")
            if "visionTest" in match:
                test = match["visionTest"]
                print(f"    vision test: {'PASS' if test['passed'] else 'FAIL'} ({test.get('elapsedSec')}s) {test.get('error') or ''}")

    if args.out:
        Path(args.out).write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"report written: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
