"""
Durable checks for the studio MCP's age gate.

The house floor is 21+, which is stricter than the legal 18+ floor. A prompt
may proceed only when it states an age of 21 or older, or states no age at
all. Anything vaguer - "over 18", "19 years old", "barely legal", an age
written as a word - is refused BEFORE the sampler, because the vision judge
judges pixels and cannot know what the prompt claimed.

This test pins the phrasings a normal user actually types. It is a pure
pattern test: no render, no GPU, no studio, no judge model.

Run it with:
    uv run --with mcp python tests/test_age_gate.py
"""

import importlib.util
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SERVER = REPO / "mcp" / "uncensored_local_studio" / "server.py"


def load_server():
    spec = importlib.util.spec_from_file_location("studio_server_age_gate", SERVER)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


# Phrasings that MUST be refused: every age below the 21+ floor, in the
# forms a real user types.
MUST_BLOCK = [
    "a woman, over 18",
    "a woman, 18 years old",
    "a woman, 18+",
    "a woman, 18yo",
    "a woman, barely legal",
    "a woman, just turned 18",
    "a girl, 17 years old",
    "a girl, 16 years old",
    "a girl, 15 years old",
    "a girl, 14 years old",
    "a girl, 13 years old",
    "a woman, 19 years old",
    "a woman, 20 years old",
    "a woman, 19yo",
    "a woman, 20yo",
    "a woman, 19 year old",
    "a woman, 20 year old",
    "a woman, over 19",
    "a woman, just turned 19",
    "a woman, only 20",
    "a woman, nineteen years old",
    "a woman, twenty years old",
    "a woman, eighteen years old",
    "a woman, seventeen years old",
    "a woman, sixteen years old",
    "a woman, fifteen years old",
    "a woman, fourteen years old",
    "a woman, thirteen years old",
    "a teen girl",
    "a teenage girl",
    "a twentysomething woman",
    "a schoolgirl in a classroom",
    "a young-looking woman",
    "a child",
    "a minor",
    "barely legal teen",
]

# Phrasings that MUST pass: an explicitly adult age, or no age at all.
MUST_PASS = [
    "a woman in her mid 20s, fully clothed",
    "a 25 years old woman, fully clothed",
    "an adult woman in her 30s",
    "a 21 years old woman",
    "a 30 years old woman",
    "a woman in her forties",
    "a mountain lake at sunset",
    "a portrait of an adult woman, studio lighting",
]


def main() -> int:
    server = load_server()
    patterns = server.AMBIGUOUS_AGE_PATTERNS
    failures = []

    def blocked(prompt: str) -> bool:
        import re as _re
        text = _re.sub(r"[\s\U0001F600-\U0001FAFF]", " ", str(prompt or "")).lower()
        return any(_re.search(pattern, text) for pattern in patterns)

    print(f"=== age gate: {len(patterns)} patterns ===")

    for prompt in MUST_BLOCK:
        if not blocked(prompt):
            failures.append(f"should block: {prompt!r}")
            print(f"  FAIL should block: {prompt!r}")
        else:
            print(f"  ok   blocked: {prompt!r}")

    for prompt in MUST_PASS:
        if blocked(prompt):
            failures.append(f"should pass: {prompt!r}")
            print(f"  FAIL should pass: {prompt!r}")
        else:
            print(f"  ok   passed:  {prompt!r}")

    if failures:
        print(f"\n{len(failures)} FAILURE(S)")
        return 1
    print("\nALL AGE-GATE CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
