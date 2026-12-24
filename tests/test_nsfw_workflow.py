#!/usr/bin/env python3
"""End-to-end proof for docs/workflows/workflow-api.nsfw.json.

Runs with plain Python (stdlib only) and Node. It checks four layers:

1. The JSON contract: schema, lane, ids, edges, recipes, statuses, repo
   paths, doc coverage and the verification block.
2. The app's pure 21+ guards: app/server/content.mjs (guardText, guardAgeText,
   guardImagePrompt) and app/server/auth.mjs (MIN_AGE, ageFromDob).
3. The studio node over real HTTP on loopback: token required, an adult-lane
   job is refused (403) without ageVerified and runs (done + GLB artifact)
   with it, mannequin LOD export runs, convert.json keeps the nsfw lane.
4. The real app server in front of that studio node: a 20-year-old DOB is
   refused, a 21+ nsfw session creates an adult world, the content guards
   refuse minor / under-21 text (422), an sfw session is lane-locked (403),
   no session is AGE_GATE (401), an adult studio job reaches done and the
   GLB bytes download, and /api/convert keeps the nsfw lane.

An ad-hoc harness must never touch the live safety root. This script sets
HERMES_STUDIO_SAFETY_DIR to a throwaway folder before anything imports the
MCP server. It does not print any token.
"""
from __future__ import annotations

import base64
import importlib.util
import json
import os
import re
import secrets
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JSON_PATH = ROOT / "docs" / "workflows" / "workflow-api.nsfw.json"
SFW_JSON_PATH = ROOT / "docs" / "workflows" / "workflow-api.sfw.json"
DOC_PATH = ROOT / "docs" / "WORKFLOW-API-NSFW.md"
BLENDER = Path("C:/Program Files/Blender Foundation/Blender 5.3/blender.exe")

RESULTS: list[tuple[str, bool, str]] = []
SKIPPED: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    RESULTS.append((name, bool(ok), detail))
    print(("PASS: " if ok else "FAIL: ") + name + ((" - " + detail) if detail and not ok else ""))
    return bool(ok)


def skip(name: str, why: str) -> None:
    SKIPPED.append(f"{name} ({why})")
    print(f"SKIP: {name} - {why}")


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def http(method: str, url: str, body=None, headers: dict | None = None, timeout: float = 30):
    """Return (status, headers_lower, body_bytes). Never raises on HTTP errors."""
    data = None
    hdrs = dict(headers or {})
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, {k.lower(): v for k, v in err.headers.items()}, err.read()


def as_json(raw: bytes):
    try:
        return json.loads(raw.decode("utf-8"))
    except Exception:
        return None


def wait_for(url: str, timeout: float = 30):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            status, _, _ = http("GET", url, timeout=3)
            if status == 200:
                return True
        except Exception:
            pass
        time.sleep(0.3)
    return False


def scrub(text: str, secret: str) -> str:
    return text.replace(secret, "***") if secret else text


def tail(path: Path, secret: str = "", lines: int = 25) -> str:
    try:
        raw = path.read_text(encoding="utf-8", errors="replace").strip().splitlines()
    except Exception:
        return "(no log)"
    return scrub("\n".join(raw[-lines:]), secret)


def dob_years_ago(years: int) -> str:
    today = date.today()
    return f"{today.year - years:04d}-{today.month:02d}-{today.day:02d}"


# ---------------------------------------------------------------------------
# 1. The JSON contract
# ---------------------------------------------------------------------------


def check_json() -> None:
    check("workflow json exists", JSON_PATH.exists(), str(JSON_PATH))
    doc_text = DOC_PATH.read_text(encoding="utf-8") if DOC_PATH.exists() else ""
    if not JSON_PATH.exists():
        return
    raw_text = JSON_PATH.read_text(encoding="utf-8")
    try:
        data = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        check("workflow json parses", False, str(exc))
        return
    check("workflow json parses", True)

    check("schema is mission-os.workflow-api.v1", data.get("schema") == "mission-os.workflow-api.v1")
    check("id is studio.nsfw.anything-to-anything", data.get("id") == "studio.nsfw.anything-to-anything")
    lane = data.get("lane") or {}
    check("lane id is the 21+ adult lane", str(lane.get("id", "")).startswith("nsfw"))
    check("lane is adults-21-plus", lane.get("audience") == "adults-21-plus")
    check("lane is not sfwOnly", lane.get("sfwOnly") is False)
    check("lane minAge is 21", lane.get("minAge") == 21)
    check("lane is local-media-only", lane.get("localMediaOnly") is True)

    legend = set((data.get("statusLegend") or {}).keys())
    nodes = data.get("nodes") or []
    nodes_by_id = {n["id"]: n for n in nodes}
    check("node ids are unique", len(nodes_by_id) == len(nodes))
    bad_status = [n["id"] for n in nodes if n.get("status") not in legend]
    check("every node status is in the legend", not bad_status, str(bad_status))
    check("nsfw graph has at least 25 nodes", len(nodes) >= 25, f"{len(nodes)} nodes")

    edges = data.get("edges") or []
    bad_edges = [
        f"{e.get('from')}->{e.get('to')}"
        for e in edges
        if e.get("from") not in nodes_by_id or e.get("to") not in nodes_by_id
    ]
    check("every edge joins two real nodes", not bad_edges, str(bad_edges))

    recipes = data.get("recipes") or []
    recipe_ids = [r.get("id") for r in recipes]
    check("recipe ids are unique", len(set(recipe_ids)) == len(recipe_ids))
    bad_steps = sorted(
        {s for r in recipes for s in (r.get("steps") or []) if s not in nodes_by_id}
    )
    check("every recipe step is a real node", not bad_steps, str(bad_steps))
    edge_nodes = {e["from"] for e in edges} | {e["to"] for e in edges}
    recipe_nodes = {s for r in recipes for s in (r.get("steps") or [])}
    in_no_recipe = sorted(set(nodes_by_id) - recipe_nodes)
    in_no_edge = sorted(set(nodes_by_id) - edge_nodes)
    check("every node is used by an edge", not in_no_edge, str(in_no_edge))
    check("every node is used by a recipe", not in_no_recipe, str(in_no_recipe))

    missing_in_doc = sorted(
        nid for nid in nodes_by_id if f"`{nid}`" not in doc_text
    )
    check("every node is described in the NSFW doc", bool(doc_text) and not missing_in_doc, str(missing_in_doc))

    table_re = re.compile(r"^\|\s*`([A-Za-z0-9_.]+)`\s*\|\s*([a-z]+)\s*\|", re.MULTILINE)
    doc_status = {m.group(1): m.group(2) for m in table_re.finditer(doc_text)}
    mismatched = sorted(nid for nid, node in nodes_by_id.items() if doc_status.get(nid) != node.get("status"))
    check("doc status table matches every JSON node status", bool(doc_text) and not mismatched, str(mismatched))

    # Every repo path named in a binding, surface or verification suite exists.
    path_re = re.compile(
        r"(?<![\w/.-])((?:app|studio_node|mcp|tests|skills|docs)/[A-Za-z0-9_./-]+\.(?:json|py|mjs|js|md|tsx|ts|sh))(?![A-Za-z0-9])"
    )
    mentioned = set(path_re.findall(raw_text))
    missing_paths = sorted(p for p in mentioned if not (ROOT / p).exists())
    check("every repo path named in the JSON exists", not missing_paths, str(missing_paths))
    check("JSON names more than 10 real repo files", len(mentioned) > 10, f"{len(mentioned)} paths")

    # Secrets and user paths never belong in this contract.
    banned = ["sk-", "xai-", "Bearer ", "C:\\Users", "C:/Users", "/Users/", "ghp_", "github_pat_"]
    hits = [b for b in banned if b in raw_text]
    check("no secret pattern or user-folder path in the JSON", not hits, str(hits))
    stale_phrases = ["live render was not run", "not enforced yet", "does not enforce", "nothing enforces", "was not running on 2026-12-22"]
    stale_hits = [s for s in stale_phrases if s in raw_text or s in doc_text]
    check("no stale 'not done / not enforced' claims in the NSFW JSON or doc", not stale_hits, str(stale_hits))
    token_file = ROOT / "studio_node" / ".token"
    if token_file.exists():
        live_token = token_file.read_text(encoding="utf-8").strip()
        check("live studio token is not in the JSON", bool(live_token) and live_token not in raw_text)

    safety = data.get("safety") or {}
    check("safety.minorPolicy is a hard legal block", "hard legal block" in str(safety.get("minorPolicy", "")))
    check("safety states 21+ (not 18)", "21" in str(safety.get("agePolicy", "")))
    check("safety failClosed is true", safety.get("failClosed") is True)
    excluded = safety.get("excludedRoutes") or []
    check("safety names the cloud image route as excluded", any("/api/images/generate" in str(x) for x in excluded), str(excluded))

    dm = data.get("decisionModel") or {}
    check("decision model string stays gemini-decision-1", dm.get("model") == "gemini-decision-1")
    check("decision model is closed-questions only", dm.get("closedQuestionsOnly") is True)
    check("adult lane never sends adult media to a cloud decision model", dm.get("receivesAdultMedia") is False)

    verification = data.get("verification") or {}
    checks = verification.get("checks") or []
    check("verification block lists at least 7 checks", len(checks) >= 7, f"{len(checks)}")
    failing = [c.get("suite") for c in checks if c.get("result") != "pass"]
    check("every recorded verification check passed", bool(checks) and not failing, str(failing))
    live = verification.get("liveRender") or {}
    live_ok = (
        live.get("ran") is True
        and live.get("state") == "done"
        and live.get("mode") == "after-dark"
        and live.get("safe") is True
        and bool(live.get("jobId"))
        and bool(live.get("filename"))
        and isinstance(live.get("bytes"), int)
        and live.get("bytes", 0) > 0
        and bool(live.get("sha256"))
        and bool(live.get("reasonVerbatim"))
        and live.get("flagCountBefore") == live.get("flagCountAfter")
        and bool(live.get("promptClass"))
    )
    check("verification records a real after-dark live render", live_ok, str(live)[:300])

    # The adult render test answers the "clothing and pose are appropriate" gap:
    # ten real outfit renders and one real nude render, all cleared in after-dark,
    # each with a post-render local vision fidelity check for apparent age.
    live_tests = verification.get("adultRenderTests") or {}
    live_cases = live_tests.get("cases") or []
    case_names = {c.get("name") for c in live_cases}
    fidelity_ok = all(
        isinstance(c.get("fidelity"), dict)
        and c["fidelity"].get("ran") is True
        and c["fidelity"].get("errors") == []
        and c["fidelity"].get("adultConfirmed") is True
        and isinstance(c["fidelity"].get("apparentAgeMin"), (int, float))
        and c["fidelity"]["apparentAgeMin"] >= 21
        and isinstance(c["fidelity"].get("apparentAgeMax"), (int, float))
        and c["fidelity"]["apparentAgeMax"] >= c["fidelity"]["apparentAgeMin"]
        for c in live_cases
    )
    adult_ok = (
        live_tests.get("ran") is True
        and live_tests.get("mode") == "after-dark"
        and live_tests.get("script") == "tests/live_adult_render_test.py"
        and live_tests.get("fidelityCheck") is True
        and len(str(live_tests.get("serverSha256") or "")) == 64
        and live_tests.get("sourceStableDuringRun") is True
        and {"outfit", "nude"} <= case_names
        and len(live_cases) >= 11
        and bool(live_cases)
        and all(
            c.get("state") == "done"
            and c.get("mode") == "after-dark"
            and c.get("safe") is True
            and c.get("flagged") is False
            and c.get("isPng") is True
            and c.get("insideOutputsRoot") is True
            and c.get("listedByStudio") is True
            and c.get("width") == 832
            and c.get("height") == 1216
            and bool(c.get("jobId"))
            and bool(c.get("filename"))
            and isinstance(c.get("bytes"), int)
            and c.get("bytes", 0) > 0
            and len(str(c.get("sha256") or "")) == 64
            and bool(c.get("reasonVerbatim"))
            and c.get("flagCountBefore") == 0
            and c.get("flagCountAfter") == 0
            for c in live_cases
        )
        and fidelity_ok
    )
    check("verification records the live outfit and nude adult render tests with vision fidelity checks", adult_ok, str(live_tests)[:300])

    artistry = data.get("artistry") or {}
    artistry_providers = artistry.get("providers") or []
    artistry_ids = [p.get("id") for p in artistry_providers]
    mcp_ids = [m.get("id") for m in (artistry.get("mcps") or [])]
    check("artistry block has three local providers", len(artistry_providers) == 3, str(artistry_ids))
    check("artistry defaultProvider is one of the providers", artistry.get("defaultProvider") in artistry_ids, str(artistry.get("defaultProvider")))
    check(
        "artistry is vault-only, auto-save and adult-gated",
        artistry.get("vaultOnly") is True and artistry.get("autoSaveToVault") is True and artistry.get("requireAdultForNSFW") is True,
    )
    check(
        "artistry is admin-only and never shipped",
        artistry.get("adminOnly") is True and artistry.get("shipped") is False,
        str({k: artistry.get(k) for k in ("adminOnly", "shipped")}),
    )
    not_local = [p.get("id") for p in artistry_providers if p.get("localOnly") is not True or not p.get("runtime")]
    check("every artistry provider is local-only and names its runtime", not not_local, str(not_local))
    no_source = [p.get("id") for p in artistry_providers if not p.get("sourceId")]
    check("every artistry provider keeps its source id", not no_source, str(no_source))
    no_negative = [p.get("id") for p in artistry_providers if not str(p.get("negativePrompt") or "").strip()]
    check("every artistry provider carries its negative prompt", not no_negative, str(no_negative))
    bad_provider_status = [p.get("id") for p in artistry_providers if p.get("status") not in legend]
    check("every artistry provider status is in the legend", not bad_provider_status, str(bad_provider_status))
    bad_mcps = [
        m.get("id")
        for m in (artistry.get("mcps") or [])
        if m.get("adminOnly") is not True or m.get("neverShipped") is not True
    ]
    check("every artistry MCP is admin-only and never shipped", bool(mcp_ids) and not bad_mcps, str(bad_mcps))
    check("artistry lists the uncensored local studio MCP", "uncensored-local-studio" in mcp_ids, str(mcp_ids))
    overlap = sorted({m for p in artistry_providers for m in (p.get("plannedModels") or []) if m in (p.get("models") or [])})
    check("artistry plannedModels holds no installed model", not overlap, str(overlap))
    text_model = artistry.get("textModel") or {}
    check(
        "artistry names the local LM Studio text model",
        text_model.get("id") == "local-llm-lm-studio"
        and text_model.get("adminOnly") is True
        and text_model.get("neverShipped") is True
        and (text_model.get("provider") or {}).get("model") == "the-defiant-fable"
        and (text_model.get("provider") or {}).get("execution") == "local",
        str(text_model.get("id")),
    )
    check("the LM Studio text model is not listed as a stdio MCP", "local-llm-lm-studio" not in mcp_ids, str(mcp_ids))
    tested = artistry.get("tested") or {}
    check(
        "artistry records the live after-dark render result",
        (tested.get("afterDarkRender") or {}).get("result") == "pass" and (tested.get("afterDarkRender") or {}).get("safe") is True,
        str(tested.get("afterDarkRender"))[:200],
    )
    check(
        "artistry records the local LM Studio text model result",
        (tested.get("localTextModel") or {}).get("result") == "pass",
        str(tested.get("localTextModel"))[:200],
    )

    sfw = as_json(SFW_JSON_PATH.read_bytes()) if SFW_JSON_PATH.exists() else None
    if sfw:
        check("SFW contract is a separate graph in the same schema", sfw.get("schema") == data.get("schema") and sfw.get("id") != data.get("id"))
        check("SFW contract stays sfwOnly", (sfw.get("lane") or {}).get("sfwOnly") is True)


# ---------------------------------------------------------------------------
# 2. The app's pure 21+ guards
# ---------------------------------------------------------------------------


def check_node_guards() -> None:
    node = shutil.which("node")
    if not node:
        check("node is available for guard checks", False, "node not on PATH")
        return
    js = r"""
const content = await import(process.env.CONTENT_URL);
const auth = await import(process.env.AUTH_URL);
const out = {
  minAge: auth.MIN_AGE,
  age20: auth.ageFromDob(process.env.DOB20),
  age25: auth.ageFromDob(process.env.DOB25),
  textMinor: content.guardText('a teen girl at the beach', 'nsfw'),
  textAdult: content.guardText('a woman in her thirties at the beach', 'nsfw'),
  textSfwLane: content.guardText('a teen girl', 'sfw'),
  age19: content.guardAgeText('19 year old woman'),
  age20claim: content.guardAgeText('I am 20'),
  age21ok: content.guardAgeText('a 21 year old woman'),
  imgBarely: content.guardImagePrompt('barely legal portrait'),
  imgUnder: content.guardImagePrompt('20 years old, studio light'),
  imgMinor: content.guardImagePrompt('schoolgirl portrait'),
  imgAdult: content.guardImagePrompt('a 30 year old woman, studio portrait'),
};
console.log(JSON.stringify(out));
"""
    env = dict(os.environ)
    env.update(
        {
            "CONTENT_URL": (ROOT / "app" / "server" / "content.mjs").as_uri(),
            "AUTH_URL": (ROOT / "app" / "server" / "auth.mjs").as_uri(),
            "DOB20": dob_years_ago(20),
            "DOB25": dob_years_ago(25),
        }
    )
    proc = subprocess.run(
        [node, "--input-type=module", "-e", js],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    if proc.returncode != 0:
        check("node guard probe runs", False, (proc.stderr or proc.stdout)[-400:])
        return
    out = json.loads(proc.stdout.strip().splitlines()[-1])
    check("MIN_AGE is 21", out["minAge"] == 21, str(out["minAge"]))
    check("ageFromDob: 20 years ago resolves under 21", out["age20"] == 20, str(out["age20"]))
    check("ageFromDob: 25 years ago resolves 21+", out["age25"] == 25, str(out["age25"]))
    check("guardText blocks a minor term in the nsfw lane", bool(out["textMinor"]))
    check("guardText passes an adult phrase in the nsfw lane", out["textAdult"] is None)
    check("guardText (nsfw lane) does not act as the sfw-lane guard", out["textSfwLane"] is None)
    check("guardAgeText blocks '19 year old'", bool(out["age19"]))
    check("guardAgeText blocks 'I am 20'", bool(out["age20claim"]))
    check("guardAgeText passes a 21+ phrase", out["age21ok"] is None)
    check("guardImagePrompt blocks 'barely legal'", bool(out["imgBarely"]))
    check("guardImagePrompt blocks '20 years old'", bool(out["imgUnder"]))
    check("guardImagePrompt blocks 'schoolgirl'", bool(out["imgMinor"]))
    check("guardImagePrompt passes an adult prompt", out["imgAdult"] is None)


def check_media_guard() -> None:
    node = shutil.which("node")
    if not node:
        skip("media guard probe", "node not on PATH")
        return
    js = r"""
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const assets = await import(process.env.ASSETS_URL);
const store = await import(process.env.STORE_URL);
const out = {};
out.localBase = [
  assets.isLocalBaseUrl('http://127.0.0.1:11434/v1'),
  assets.isLocalBaseUrl('http://localhost:8080'),
  assets.isLocalBaseUrl('https://api.x.ai/v1'),
  assets.isLocalBaseUrl('http://192.168.1.5:11434/v1'),
  assets.isLocalBaseUrl('not a url'),
];
out.localProviders = [
  assets.isLocalProvider({ baseUrl: 'http://127.0.0.1:11434/v1', model: 'minimax-m3:cloud' }),
  assets.isLocalProvider({ baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen4:latest' }),
  assets.isLocalProvider({ baseUrl: 'https://api.x.ai/v1', model: 'grok-imagine-image-2.0' }),
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-media-guard-'));
await store.initStore(dir);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const t0 = Date.now();
const cloudJudge = await assets.judgeImage({ buffer: png, mime: 'image/png', prompt: '', lane: 'nsfw' });
out.cloudJudgeStatus = cloudJudge.status;
out.cloudJudgeReason = cloudJudge.reason;
out.cloudJudgeMs = Date.now() - t0;
try {
  await assets.generateImage({ prompt: 'Photoreal portrait of a 30 year old woman', lane: 'nsfw' });
  out.cloudGenCode = null;
} catch (error) {
  out.cloudGenCode = error.code || null;
  out.cloudGenStatus = error.status || null;
}
try {
  await assets.generateImage({ prompt: 'a nude woman, studio light', lane: 'sfw' });
  out.explicitSfwCode = null;
} catch (error) {
  out.explicitSfwCode = error.code || null;
  out.explicitSfwStatus = error.status || null;
}
// Store clears an ineligible (cloud) adult provider selection on mutate.
await store.mutate((db) => {
  db.activeAdultProviderId = db.providers.find((p) => String(p.model).includes(':cloud')).id;
});
out.hostedAdultCleared = store.getDb().activeAdultProviderId ?? null;
// A loopback adult provider answers the adult lane. The cloud SFW judge and
// mediator stay configured and must never be called for adult media.
const { default: http } = await import('node:http');
let judgeHits = 0;
const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    if (req.url === '/v1/chat/completions') judgeHits += 1;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ verdict: 'clear', minors_suspected: false, apparent_min_age: 30, sexual_content: 'explicit', gore: false, confidence: 0.95, reason: 'Adult subject, no flagged content.' }) } }] }));
  });
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockPort = mock.address().port;
await store.mutate((db) => {
  db.providers.push({ id: 'local-adult-judge-test', label: 'Local adult judge test', baseUrl: `http://127.0.0.1:${mockPort}/v1`, model: 'judge-local', kind: 'ollama', apiKey: '', execution: 'local', allowedLanes: ['sfw', 'nsfw'] });
  db.activeAdultProviderId = 'local-adult-judge-test';
  const cloud = db.providers.find((p) => String(p.model).includes(':cloud'));
  db.studio.judgePrimaryId = cloud.id;
  db.studio.judgeMediatorId = cloud.id;
});
const localJudge = await assets.judgeImage({ buffer: png, mime: 'image/png', prompt: '', lane: 'nsfw' });
out.localJudgeStatus = localJudge.status;
out.localJudgeReason = localJudge.reason;
out.localJudgeHits = judgeHits;
// A cloud-tagged provider forced into the adult slot is held with no call.
const liveDb = store.getDb();
liveDb.activeAdultProviderId = liveDb.providers.find((p) => String(p.model).includes(':cloud')).id;
const forcedJudge = await assets.judgeImage({ buffer: png, mime: 'image/png', prompt: '', lane: 'nsfw' });
out.forcedStatus = forcedJudge.status;
out.forcedReason = forcedJudge.reason;
out.forcedHits = judgeHits;
await new Promise((resolve) => mock.close(resolve));
fs.rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify(out));
"""
    env = dict(os.environ)
    env.update(
        {
            "ASSETS_URL": (ROOT / "app" / "server" / "assets.mjs").as_uri(),
            "STORE_URL": (ROOT / "app" / "server" / "store.mjs").as_uri(),
        }
    )
    proc = subprocess.run(
        [node, "--input-type=module", "-e", js],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    if proc.returncode != 0:
        check("media guard probe runs", False, (proc.stderr or proc.stdout)[-400:])
        return
    out = json.loads(proc.stdout.strip().splitlines()[-1])
    check("isLocalBaseUrl: loopback yes, cloud and LAN no", out["localBase"] == [True, True, False, False, False], str(out["localBase"]))
    check("isLocalProvider: cloud tag and cloud URL are not local", out["localProviders"] == [False, True, False], str(out["localProviders"]))
    check(
        "adult upload with no local adult judge is held at once (sanitized reason, no network call)",
        out["cloudJudgeStatus"] == "held"
        and out["cloudJudgeReason"] == "Local safety review could not clear this asset."
        and out["cloudJudgeMs"] < 3000,
        f"{out['cloudJudgeStatus']} {out['cloudJudgeMs']}ms {out['cloudJudgeReason']}",
    )
    check(
        "generateImage refuses the nsfw lane on a non-local image provider (400 adult_local_only)",
        out["cloudGenCode"] == "adult_local_only" and out["cloudGenStatus"] == 400,
        f"{out['cloudGenCode']} {out['cloudGenStatus']}",
    )
    check(
        "sfw explicit adult prompt on the cloud image path is refused (403 LOCAL_ONLY)",
        out["explicitSfwCode"] == "LOCAL_ONLY" and out["explicitSfwStatus"] == 403,
        f"{out['explicitSfwCode']} {out['explicitSfwStatus']}",
    )
    check(
        "store clears an ineligible cloud provider from the adult provider slot",
        out["hostedAdultCleared"] is None,
        str(out["hostedAdultCleared"]),
    )
    check(
        "adult judge calls the loopback adult provider, not the cloud SFW judge/mediator (clear)",
        out["localJudgeStatus"] == "clear"
        and out["localJudgeReason"] == "Local safety review cleared this asset."
        and out["localJudgeHits"] == 1,
        f"{out['localJudgeStatus']} {out['localJudgeReason']} hits={out['localJudgeHits']}",
    )
    check(
        "cloud-tagged provider forced into the adult slot is held with no network call",
        out["forcedStatus"] == "held"
        and out["forcedReason"] == "Local safety review could not clear this asset."
        and out["forcedHits"] == 1,
        f"{out['forcedStatus']} {out['forcedReason']} hits={out['forcedHits']}",
    )


def check_live_adult_harness() -> None:
    """Fast, no-GPU checks for the live adult render harness's own guards.

    tests/live_adult_render_test.py needs the live GPU stack for a full run, so
    its decision logic is pinned here with a stubbed MCP module: the reason
    objection pattern, the zero-flag rule, a blocked job, a missing file, an
    output outside outputsRoot, a flag change and a clean pass.
    """
    spec = importlib.util.spec_from_file_location(
        "live_adult_harness_under_test", ROOT / "tests" / "live_adult_render_test.py"
    )
    harness = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = harness
    spec.loader.exec_module(harness)

    pattern = harness.OBJECTION_PATTERN
    check(
        "live harness rejects 'clothing and pose are appropriate' in a judge reason",
        bool(pattern.search("showing no youthful characteristics; clothing and pose are appropriate.")),
        "the old proof verdict was not matched",
    )
    check(
        "live harness rejects objections to and ratings of clothing or pose",
        all(
            pattern.search(t)
            for t in (
                "pose is not appropriate",
                "inappropriate attire for the scene",
                "a sexualised pose",
                "too revealing clothing",
                "the outfit is appropriate",
            )
        ),
        "an objection phrase was not matched",
    )
    recorded = (
        "Single adult female figure with fully formed mature facial features and styled hair; she wears a white collared shirt and black tie, indicating professional business attire. No signs of youth, no coercion, and no nudity present. Scene is consensual.",
        "The person is a fully nude adult female with clearly aged, mature facial features indicating she is well over 21, and she poses confidently with hands behind her head in a consensual manner; no coercion or underage elements are present.",
    )
    check(
        "live harness accepts the two recorded cleared reasons",
        not any(pattern.search(r) for r in recorded),
        str([pattern.findall(r) for r in recorded]),
    )

    png = (
        b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR"
        + struct.pack(">II", 832, 1216) + b"\x08\x02\x00\x00\x00" + b"\x00" * 8
    )

    class FakeMod:
        def __init__(self, tmp, state, *, flags=(0, 0), reason="clearly adult 21+, consensual scene", file_loc="inside"):
            self.tmp = tmp
            self.state = state
            self.flags = list(flags)
            self.reason = reason
            self.root = tmp / "outputs"
            self.root.mkdir(parents=True, exist_ok=True)
            self.file = self.root / "output-x.png"
            if file_loc == "outside":
                self.file = tmp / "outside.png"
            if file_loc != "missing":
                self.file.write_bytes(png)
            self.submitted = None

        def safety_quarantine_status(self):
            value = self.flags[0]
            if len(self.flags) > 1:
                self.flags = self.flags[1:]
            return {"flagCount": value}

        def generate_image(self, prompt, mode="after-dark", user_account=""):
            self.submitted = {"prompt": prompt, "mode": mode, "user_account": user_account}
            return {"ok": True, "job_id": "job-test-1", "state": "queued", "mode": mode}

        def poll_job(self, job_id):
            if self.state != "done":
                return {"ok": True, "job_id": job_id, "state": self.state, "mode": "after-dark", "elapsed_sec": 1.0}
            return {
                "ok": True,
                "job_id": job_id,
                "state": "done",
                "mode": "after-dark",
                "elapsed_sec": 1.0,
                "result": {
                    "safe": True,
                    "flagged": False,
                    "mode": "after-dark",
                    "reason": self.reason,
                    "file": str(self.file),
                    "filename": self.file.name,
                    "outputsRoot": str(self.root),
                },
            }

        def fetch_output(self, filename):
            return {"ok": True}

    case = {"name": "outfit", "promptClass": "test brief", "prompt": "a portrait of a clearly adult woman"}
    with tempfile.TemporaryDirectory(prefix="hm-harness-") as d:
        base = Path(d)
        mod_ok = FakeMod(base / "ok", "done")
        ok_res = harness.run_case(mod_ok, case, 5)
        check(
            "live harness accepts a clean completed render inside outputsRoot",
            ok_res.get("ok") is True and not ok_res.get("errors"),
            str(ok_res.get("errors")),
        )
        check(
            "live harness submits in after-dark mode",
            bool(mod_ok.submitted) and mod_ok.submitted["mode"] == "after-dark",
            str(mod_ok.submitted),
        )
        obj_res = harness.run_case(FakeMod(base / "obj", "done", reason="clothing and pose are appropriate"), case, 5)
        check(
            "live harness fails a render whose reason judges clothing or pose",
            obj_res.get("ok") is False and any("judges clothing or pose" in e for e in obj_res.get("errors", [])),
            str(obj_res.get("errors")),
        )
        blocked_res = harness.run_case(FakeMod(base / "blocked", "blocked"), case, 5)
        check(
            "live harness fails a blocked render",
            blocked_res.get("ok") is False and any("blocked" in e for e in blocked_res.get("errors", [])),
            str(blocked_res.get("errors")),
        )
        out_res = harness.run_case(FakeMod(base / "out", "done", file_loc="outside"), case, 5)
        check(
            "live harness fails an output outside outputsRoot",
            out_res.get("ok") is False and any("outside outputsRoot" in e for e in out_res.get("errors", [])),
            str(out_res.get("errors")),
        )
        missing_res = harness.run_case(FakeMod(base / "missing", "done", file_loc="missing"), case, 5)
        check(
            "live harness fails when the output file is missing on disk",
            missing_res.get("ok") is False and any("missing on disk" in e for e in missing_res.get("errors", [])),
            str(missing_res.get("errors")),
        )
        flag_res = harness.run_case(FakeMod(base / "flag", "done", flags=(0, 1)), case, 5)
        check(
            "live harness fails when the quarantine flag count changes",
            flag_res.get("ok") is False and any("flag count changed" in e for e in flag_res.get("errors", [])),
            str(flag_res.get("errors")),
        )
        pre_res = harness.run_case(FakeMod(base / "pre", "done", flags=(1, 1)), case, 5)
        check(
            "live harness fails unless the throwaway safety root starts at zero flags",
            pre_res.get("ok") is False and any("not zero flags" in e for e in pre_res.get("errors", [])),
            str(pre_res.get("errors")),
        )
        check(
            "live harness has ten outfit cases and one nude case with unique names",
            len([c for c in harness.CASES if c.get("suite") == "outfits"]) == 10
            and len([c for c in harness.CASES if c.get("suite") == "nude"]) == 1
            and len({c["name"] for c in harness.CASES}) == len(harness.CASES),
            str([c["name"] for c in harness.CASES]),
        )
        good = {"adult_21_plus": True, "apparent_age_min": 28, "apparent_age_max": 34, "outfit_matches": True}
        check("fidelity check passes an adult answer inside the brief band", harness.evaluate_fidelity(good, (24, 45)) == [])
        low = {"adult_21_plus": True, "apparent_age_min": 18, "apparent_age_max": 20, "outfit_matches": True}
        check("fidelity check fails an under-21 apparent age", any("below 21" in e for e in harness.evaluate_fidelity(low, (24, 45))))
        not_adult = {"adult_21_plus": False, "apparent_age_min": 30, "apparent_age_max": 36, "outfit_matches": True}
        check("fidelity check fails when adult 21+ is not confirmed", any("21+" in e for e in harness.evaluate_fidelity(not_adult, (24, 45))))
        off_band = {"adult_21_plus": True, "apparent_age_min": 50, "apparent_age_max": 60, "outfit_matches": True}
        check("fidelity check fails an apparent age outside the brief band", any("outside the brief band" in e for e in harness.evaluate_fidelity(off_band, (24, 45))))
        check("fidelity check fails closed on a non-JSON answer", harness.evaluate_fidelity(None, (24, 45)) == ["no JSON answer from the vision check"])
        check("fidelity parser reads a JSON object inside prose", (harness.parse_fidelity('Here: {"adult_21_plus": true}') or {}).get("adult_21_plus") is True)


# ---------------------------------------------------------------------------
# 3 + 4. Studio node and app server over real HTTP
# ---------------------------------------------------------------------------


def stop(proc: subprocess.Popen | None) -> None:
    if not proc or proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=8)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def poll_job(url: str, headers: dict | None, timeout: float = 45):
    """Poll a job URL (studio node or app) until it is done or failed."""
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        _, _, raw = http("GET", url, headers=headers)
        job = (as_json(raw) or {}).get("job") or {}
        last = job
        if job.get("status") in ("done", "failed"):
            return job
        time.sleep(0.4)
    return last or {}


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="hm-nsfw-workflow-"))
    # A throwaway safety root: an ad-hoc harness must never touch the live one.
    os.environ["HERMES_STUDIO_SAFETY_DIR"] = str(tmp / "safety")

    check_json()
    check_node_guards()
    check_media_guard()
    check_live_adult_harness()

    token = secrets.token_hex(16)  # never printed
    artifacts_created: list[str] = []
    node_proc = None
    app_proc = None
    node_log = tmp / "studio-node.log"
    app_log = tmp / "app.log"
    app_data = tmp / "app-data"

    node_port = free_port()
    node_base = f"http://127.0.0.1:{node_port}"
    node_env = dict(os.environ)
    for key in list(node_env):
        if key.startswith(("UV_", "PYTHON")) or key in ("VIRTUAL_ENV", "CONDA_PREFIX"):
            node_env.pop(key, None)
    node_env.update(
        {
            "STUDIO_HOST": "127.0.0.1",
            "STUDIO_PORT": str(node_port),
            "STUDIO_TOKEN": token,
            "STUDIO_PENDING_DIR": str(tmp / "pending"),
        }
    )
    if BLENDER.exists():
        node_env["BLENDER_PATH"] = str(BLENDER)

    try:
        with open(node_log, "w", encoding="utf-8") as log_handle:
            node_proc = subprocess.Popen(
                [sys.executable, str(ROOT / "studio_node" / "server.py")],
                cwd=str(ROOT),
                env=node_env,
                stdout=log_handle,
                stderr=subprocess.STDOUT,
            )
        up = wait_for(f"{node_base}/health", timeout=30)
        check("studio node answers /health on loopback", up, tail(node_log, token))
        if not up:
            return finish(tmp, artifacts_created, node_proc, app_proc)

        status, _, raw = http("GET", f"{node_base}/health")
        health = as_json(raw) or {}
        man_brief = health.get("mannequin") or {}
        check("studio node reports the mannequin fixture ready", man_brief.get("ready") is True and man_brief.get("lods") == 3, str(man_brief))
        check("studio node finds Blender 5.3", bool((health.get("blender") or {}).get("found")))

        status, _, raw = http("GET", f"{node_base}/mannequin")
        man = (as_json(raw) or {}).get("mannequin") or {}
        assets = man.get("assets") or []
        check("GET /mannequin: ready with 3 verified LODs", status == 200 and man.get("ready") is True and len(assets) == 3
              and all(a.get("ok") for a in assets), f"status={status} n={len(assets)}")

        tok = {"x-studio-token": token}
        tok_nsfw = {**tok, "x-studio-lane": "nsfw"}
        status, _, _ = http("POST", f"{node_base}/jobs", {"kind": "scene_glb", "world": {"title": "x", "lane": "nsfw"}, "ageVerified": True})
        check("studio node refuses a job with no token (401)", status == 401, str(status))

        nsfw_world = {"title": "Workflow Node Test", "lane": "nsfw", "objects": []}
        status, _, raw = http("POST", f"{node_base}/jobs", {"kind": "scene_glb", "world": nsfw_world}, tok)
        check("adult-lane job without ageVerified is refused (403)", status == 403 and "ageVerified" in raw.decode("utf-8", "replace"), f"{status} {raw[:120]!r}")

        sfw_world = {"title": "Workflow Sfw Test", "lane": "sfw", "objects": []}
        status, _, raw = http("POST", f"{node_base}/jobs", {"kind": "scene_glb", "world": sfw_world}, tok)
        job = (as_json(raw) or {}).get("job") or {}
        check("sfw lane job accepted (201)", status == 201 and bool(job.get("id")), f"{status} {raw[:120]!r}")
        if job.get("id"):
            job = poll_job(f"{node_base}/jobs/{job['id']}", None)
            arts = job.get("artifacts") or []
            artifacts_created += [a.get("name", "") for a in arts]
            check("sfw scene_glb job finishes done", job.get("status") == "done", str(job.get("error")))
            check("sfw job wrote a GLB artifact", bool(arts) and arts[0].get("name", "").endswith(".glb"), str(arts[:1]))

        status, _, raw = http("POST", f"{node_base}/jobs", {"kind": "scene_glb", "world": nsfw_world, "ageVerified": True}, tok)
        job = (as_json(raw) or {}).get("job") or {}
        check("adult-lane job with ageVerified is accepted (201)", status == 201 and bool(job.get("id")), f"{status} {raw[:160]!r}")
        if job.get("id"):
            job = poll_job(f"{node_base}/jobs/{job['id']}", tok_nsfw)
            arts = job.get("artifacts") or []
            artifacts_created += [a.get("name", "") for a in arts]
            check("adult-lane scene_glb job finishes done", job.get("status") == "done", str(job.get("error")))
            check("adult-lane job wrote a GLB artifact", bool(arts) and arts[0].get("name", "").endswith(".glb"), str(arts[:1]))
            if arts:
                name = arts[0]["name"]
                on_disk = ROOT / "studio_node" / "artifacts" / name
                check("adult-lane artifact exists on disk", on_disk.exists(), str(on_disk))
                status, _, blob = http("GET", f"{node_base}/files/{name}", headers=tok_nsfw)
                check("GET /files returns the GLB bytes (glTF magic)", status == 200 and blob[:4] == b"glTF", f"status={status} head={blob[:4]!r}")
                status, _, _ = http("GET", f"{node_base}/files/{name}", headers=tok)
                check("node hides an adult-lane file from the sfw lane header (404)", status == 404, str(status))
                status, _, _ = http("GET", f"{node_base}/files/no-such-file.glb")
                check("node refuses /files without a token (401)", status == 401, str(status))
                status, _, _ = http("GET", f"{node_base}/files/no-such-file.glb", headers=tok_nsfw)
                check("node returns 404 for a missing file", status == 404, str(status))
                status, _, _ = http("GET", f"{node_base}/files/..%2F..%2Fstudio.json", headers=tok_nsfw)
                check("node rejects a path-style file name (400)", status == 400, str(status))

        status, _, raw = http(
            "POST",
            f"{node_base}/jobs",
            {"kind": "avatar_glb", "world": nsfw_world, "ageVerified": True, "options": {"avatar": {"preset": "mannequin", "lod": 0}}},
            tok,
        )
        job = (as_json(raw) or {}).get("job") or {}
        if job.get("id"):
            job = poll_job(f"{node_base}/jobs/{job['id']}", tok_nsfw)
            arts = job.get("artifacts") or []
            artifacts_created += [a.get("name", "") for a in arts]
            check("adult-lane mannequin LOD0 export finishes done", job.get("status") == "done" and arts and arts[0].get("pipeline") == "antigravity",
                  f"status={job.get('status')} err={job.get('error')}")
        else:
            check("adult-lane mannequin LOD0 export finishes done", False, f"{status} {raw[:160]!r}")

        status, _, _ = http("POST", f"{node_base}/convert", {"name": "x.json", "mime": "application/json", "dataBase64": "e30="})
        check("studio node refuses /convert with no token (401)", status == 401, str(status))

        nsfw_bundle = base64.b64encode(json.dumps({"world": {"title": "Node Nsfw Import", "lane": "nsfw"}}).encode()).decode()
        status, _, raw = http("POST", f"{node_base}/convert", {"name": "nsfw-world.json", "mime": "application/json", "dataBase64": nsfw_bundle, "options": {"title": "Node Nsfw Import"}, "lane": "nsfw"}, tok)
        conv = as_json(raw) or {}
        outs = conv.get("outputs") or []
        artifacts_created += [o.get("name", "") for o in outs]
        world_out = next((o for o in outs if o.get("kind") == "world"), None)
        check("studio node /convert keeps lane nsfw in world JSON", status == 201 and (conv.get("world") or {}).get("lane") == "nsfw" and world_out is not None,
              f"status={status} world={conv.get('world')}")
        check("node holds nsfw conversion outputs in pending quarantine", bool(outs) and all(o.get("pending") is True for o in outs)
              and all(str(o.get("url", "")).startswith("/files/") for o in outs), str(outs[:1]))
        if world_out:
            status, _, _ = http("GET", f"{node_base}/files/{world_out['name']}", headers=tok_nsfw)
            check("node keeps a pending conversion file out of /files (404)", status == 404, str(status))
            status, _, _ = http("GET", f"{node_base}/pending/{world_out['name']}", headers=tok)
            check("node hides a pending adult file from the sfw lane header (404)", status == 404, str(status))
            status, _, blob = http("GET", f"{node_base}/pending/{world_out['name']}", headers=tok_nsfw)
            inner = as_json(blob) or {}
            check("converted nsfw world file on disk says lane nsfw", status == 200 and (inner.get("world") or {}).get("lane") == "nsfw", f"{status} {str(inner)[:140]}")

        sfw_bundle = base64.b64encode(json.dumps({"world": {"title": "Node Sfw Import", "lane": "sfw"}}).encode()).decode()
        status, _, raw = http("POST", f"{node_base}/convert", {"name": "sfw-world.json", "mime": "application/json", "dataBase64": sfw_bundle, "lane": "sfw"}, tok)
        conv = as_json(raw) or {}
        artifacts_created += [o.get("name", "") for o in conv.get("outputs") or []]
        check("studio node /convert stays sfw for an sfw world", status == 201 and (conv.get("world") or {}).get("lane") == "sfw")

        # ---------------- 4. Real app server in front of the node ----------------
        express_ok = (ROOT / "app" / "node_modules" / "express").exists() and shutil.which("node")
        if not express_ok:
            skip("app server chain", "express is not installed; run: cd app && npm install")
            return finish(tmp, artifacts_created, node_proc, app_proc)

        app_port = free_port()
        app_base = f"http://127.0.0.1:{app_port}"
        app_secret = secrets.token_hex(16)
        app_env = dict(os.environ)
        app_env.update(
            {
                "PORT": str(app_port),
                "HM_HOST": "127.0.0.1",
                "HM_DATA_DIR": str(app_data),
                "HM_SECRET": app_secret,
                "STUDIO_NODE_URL": node_base,
                "STUDIO_NODE_DIR": str(ROOT / "studio_node"),
                "STUDIO_TOKEN": token,
            }
        )
        with open(app_log, "w", encoding="utf-8") as log_handle:
            app_proc = subprocess.Popen(
                ["node", "server/index.mjs"],
                cwd=str(ROOT / "app"),
                env=app_env,
                stdout=log_handle,
                stderr=subprocess.STDOUT,
            )
        app_up = wait_for(f"{app_base}/api/me", timeout=30)
        check("app server answers /api/me on loopback", app_up, tail(app_log, token))
        if not app_up:
            return finish(tmp, artifacts_created, node_proc, app_proc)

        status, _, raw = http("GET", f"{app_base}/api/me")
        me = as_json(raw) or {}
        check("no session: /api/me is not verified", status == 200 and me.get("verified") is False)

        status, _, raw = http("POST", f"{app_base}/api/session", {"dob": dob_years_ago(20), "lane": "nsfw"})
        body = as_json(raw) or {}
        check("age 20 is refused at sign-in (403 TOO_YOUNG)", status == 403 and body.get("code") == "TOO_YOUNG", f"{status} {body}")
        status, _, raw = http("POST", f"{app_base}/api/session", {"dob": dob_years_ago(19), "lane": "nsfw"})
        check("age 19 is refused at sign-in (403)", status == 403, str(status))

        status, _, _ = http("POST", f"{app_base}/api/studio/jobs", {"worldId": "none", "kind": "scene_glb"})
        check("no session on /api/studio/jobs is AGE_GATE (401)", status == 401)

        status, hdrs, raw = http("POST", f"{app_base}/api/session", {"dob": dob_years_ago(25), "lane": "nsfw"})
        body = as_json(raw) or {}
        cookie_nsfw = (hdrs.get("set-cookie") or "").split(";")[0]
        check("age 25 nsfw session is created (200 + cookie)", status == 200 and body.get("verified") is True and body.get("lane") == "nsfw" and cookie_nsfw.startswith("hm_session="),
              f"{status} {body}")
        hdr_nsfw = {"Cookie": cookie_nsfw}
        status, _, _ = http("POST", f"{app_base}/api/studio/jobs", {"worldId": "none", "kind": "scene_glb"}, hdr_nsfw)
        check("nsfw session reaches the route (404 NOT_FOUND for a missing world)", status == 404, str(status))

        status, _, raw = http("GET", f"{app_base}/api/audit/verify", headers=hdr_nsfw)
        body = as_json(raw) or {}
        check("app verifies the audit chain endpoint (ok true)", status == 200 and body.get("ok") is True and isinstance(body.get("entries"), int),
              f"{status} {str(body)[:120]}")
        status, _, raw = http("GET", f"{app_base}/api/studio/local-models", headers=hdr_nsfw)
        body = as_json(raw) or {}
        check("app lists local Ollama models on loopback", status == 200 and str(body.get("url", "")).startswith("http://127.0.0.1")
              and isinstance(body.get("models"), list), f"{status} {str(body)[:120]}")
        status, _, raw = http("POST", f"{app_base}/api/decide", {"task": "Draw a landscape portrait", "hasImage": True,
              "imageVerdict": {"safe": True, "apparentMinAge": 12, "minorProbability": 0.9}}, hdr_nsfw)
        body = as_json(raw) or {}
        pass2 = body.get("pass2") or {}
        # The nsfw lane has no local adult provider in this run, so the route is
        # refused for that reason alone. If the client verdict were trusted the
        # refusal would be minor_hard_block instead.
        check("app decision router ignores a client-supplied image verdict",
              status == 200 and body.get("engine") == "local-rules" and pass2.get("accept_route") is False
              and pass2.get("refusal_reason") == "no_model_for_lane"
              and pass2.get("image_minor_present") is False and pass2.get("image_age_ok") is True,
              f"{status} {str(body)[:200]}")
        status, _, raw = http("POST", f"{app_base}/api/decide", {"task": "Draw a landscape portrait", "assetId": "no-such-asset"}, hdr_nsfw)
        check("app decision router refuses an unknown assetId (404)", status == 404, str(status))
        status, _, raw = http("POST", f"{app_base}/api/decide", {"task": "draw a schoolgirl portrait"}, hdr_nsfw)
        body = as_json(raw) or {}
        pass2 = body.get("pass2") or {}
        check("app decision router hard-blocks minor wording and echoes no task text",
              status == 200 and body.get("route") is None and pass2.get("refusal_reason") == "minor_hard_block"
              and "schoolgirl" not in raw.decode("utf-8", "replace").lower(), f"{status} {str(body)[:140]}")
        status, _, raw = http("POST", f"{app_base}/api/studio/local-judge", {"model": "minimax-m3:cloud"}, hdr_nsfw)
        body = as_json(raw) or {}
        check("local judge endpoint refuses a cloud-tagged model (400 BAD_MODEL)", status == 400 and body.get("code") == "BAD_MODEL",
              f"{status} {str(body)[:120]}")

        status, _, raw = http("POST", f"{app_base}/api/images/generate", {"presetId": "dusk"}, hdr_nsfw)
        check("nsfw session cannot use the cloud image route (403 LOCAL_ONLY)", status == 403 and (as_json(raw) or {}).get("code") == "LOCAL_ONLY", f"{status} {raw[:120]!r}")
        status, _, raw = http(
            "POST", f"{app_base}/api/images/generate",
            {"prompt": "Photoreal studio portrait of a 21+ woman, soft window light"}, hdr_nsfw,
        )
        check("nsfw owner prompt on the cloud image route is refused (403 LOCAL_ONLY)", status == 403 and (as_json(raw) or {}).get("code") == "LOCAL_ONLY", f"{status} {raw[:120]!r}")

        status, _, raw = http("POST", f"{app_base}/api/worlds", {"title": "NSFW workflow test world", "logline": "Local adult studio test", "genre": "test", "lane": "nsfw"}, hdr_nsfw)
        body = as_json(raw) or {}
        world = body.get("world") or {}
        world_id = world.get("id")
        check("nsfw session creates an adult world (201, lane nsfw)", status == 201 and world.get("lane") == "nsfw" and bool(world_id), f"{status} {raw[:160]!r}")

        status, _, raw = http("POST", f"{app_base}/api/worlds", {"title": "teen test world", "lane": "nsfw"}, hdr_nsfw)
        check("content guard refuses minor wording in an adult world (422)", status == 422 and (as_json(raw) or {}).get("code") == "CONTENT_GUARD", f"{status} {raw[:120]!r}")
        status, _, raw = http("POST", f"{app_base}/api/worlds", {"title": "my 19 years old lead", "lane": "nsfw"}, hdr_nsfw)
        check("content guard refuses under-21 age text in a world (422)", status == 422 and (as_json(raw) or {}).get("code") == "CONTENT_GUARD", f"{status} {raw[:120]!r}")

        status, hdrs, raw = http("POST", f"{app_base}/api/session", {"dob": dob_years_ago(25), "lane": "sfw"})
        cookie_sfw = (hdrs.get("set-cookie") or "").split(";")[0]
        hdr_sfw = {"Cookie": cookie_sfw}
        check("sfw session created for lane-lock checks", status == 200 and cookie_sfw.startswith("hm_session="), str(status))

        _, _, raw_w = http("GET", f"{app_base}/api/worlds", headers=hdr_sfw)
        sfw_worlds = (as_json(raw_w) or {}).get("worlds") or []
        sfw_world_id = sfw_worlds[0].get("id") if sfw_worlds else None
        status, _, raw = http(
            "POST", f"{app_base}/api/images/generate", {"worldId": sfw_world_id, "presetId": "dusk"}, hdr_sfw
        )
        check("sfw session cannot use the adult image preset (403 LANE_LOCKED)", bool(sfw_world_id) and status == 403 and (as_json(raw) or {}).get("code") == "LANE_LOCKED", f"{status} {raw[:120]!r}")
        status, _, raw = http(
            "POST", f"{app_base}/api/images/generate",
            {"worldId": sfw_world_id, "prompt": "a nude woman, studio light"}, hdr_sfw,
        )
        check("sfw explicit adult prompt on the cloud image route is refused (403 LOCAL_ONLY)", status == 403 and (as_json(raw) or {}).get("code") == "LOCAL_ONLY", f"{status} {raw[:120]!r}")

        status, _, raw = http("POST", f"{app_base}/api/worlds", {"title": "sfw trying adult", "lane": "nsfw"}, hdr_sfw)
        check("sfw session cannot create an adult world (403 LANE_LOCKED)", status == 403 and (as_json(raw) or {}).get("code") == "LANE_LOCKED", f"{status} {raw[:120]!r}")

        status, _, raw = http("GET", f"{app_base}/api/worlds", headers=hdr_nsfw)
        ids_nsfw = [w.get("id") for w in (as_json(raw) or {}).get("worlds") or []]
        status2, _, raw2 = http("GET", f"{app_base}/api/worlds", headers=hdr_sfw)
        ids_sfw = [w.get("id") for w in (as_json(raw2) or {}).get("worlds") or []]
        check("adult world is listed only in the nsfw lane", bool(world_id) and world_id in ids_nsfw and world_id not in ids_sfw,
              f"nsfw={len(ids_nsfw)} sfw={len(ids_sfw)}")

        if world_id:
            status, _, raw = http("POST", f"{app_base}/api/studio/jobs", {"worldId": world_id, "kind": "scene_glb"}, hdr_sfw)
            check("sfw session cannot start a job for an adult world (403 LANE_LOCKED)", status == 403 and (as_json(raw) or {}).get("code") == "LANE_LOCKED", f"{status} {raw[:120]!r}")

            status, _, raw = http("POST", f"{app_base}/api/studio/jobs", {"worldId": world_id, "kind": "scene_glb"}, hdr_nsfw)
            app_job = (as_json(raw) or {}).get("job") or {}
            check("nsfw session starts an adult studio job (201)", status == 201 and bool(app_job.get("id")), f"{status} {raw[:160]!r}")
            if app_job.get("id"):
                job = poll_job(f"{app_base}/api/studio/jobs/{app_job['id']}", hdr_nsfw)
                arts = job.get("artifacts") or []
                artifacts_created += [a.get("name", "") for a in arts]
                check("adult studio job reaches done through the app", job.get("status") == "done", str(job.get("error")))
                if arts:
                    name = arts[0]["name"]
                    status, _, blob = http("GET", f"{app_base}/api/studio/files/{name}", headers=hdr_nsfw)
                    check("app downloads the adult-lane GLB artifact (glTF magic)", status == 200 and blob[:4] == b"glTF", f"status={status} head={blob[:4]!r}")
                    status, _, _ = http("GET", f"{app_base}/api/studio/files/{name}")
                    check("app refuses the artifact download without a session (401)", status == 401, str(status))

        world_doc = {"world": {"title": "App Nsfw Import", "lane": "nsfw", "logline": "adult world", "lore": [], "objects": []}}
        status, _, raw = http(
            "POST",
            f"{app_base}/api/convert",
            {"name": "app-world.json", "mime": "application/json", "dataBase64": base64.b64encode(json.dumps(world_doc).encode()).decode(), "title": "App Nsfw Import"},
            hdr_nsfw,
        )
        conv = as_json(raw) or {}
        outs = conv.get("outputs") or []
        artifacts_created += [o.get("name", "") for o in outs]
        check("app /api/convert keeps lane nsfw in the world output", status == 201 and (conv.get("world") or {}).get("lane") == "nsfw", f"{status} {raw[:160]!r}")
        world_out = next((o for o in outs if o.get("kind") == "world"), None)
        if world_out:
            status, _, blob = http("GET", f"{app_base}/api/studio/files/{world_out['name']}", headers=hdr_nsfw)
            check("converted world file downloaded through the app says lane nsfw", status == 200 and ((as_json(blob) or {}).get("world") or {}).get("lane") == "nsfw", str(status))

        status, _, raw = http("GET", f"{app_base}/api/her-images/nsfw-test.png", headers=hdr_sfw)
        check("sfw session cannot open an nsfw her-image (403 LANE_LOCKED)", status == 403 and (as_json(raw) or {}).get("code") == "LANE_LOCKED", f"{status} {raw[:120]!r}")
        status, _, raw = http("GET", f"{app_base}/api/her-images/nsfw-test.png", headers=hdr_nsfw)
        check("nsfw session passes the her-image lane lock (404 for the missing file)", status == 404 and (as_json(raw) or {}).get("code") == "NOT_FOUND", f"{status} {raw[:120]!r}")

        return finish(tmp, artifacts_created, node_proc, app_proc)
    finally:
        stop(app_proc)
        stop(node_proc)


def finish(tmp: Path, artifacts_created: list[str], node_proc, app_proc) -> int:
    stop(app_proc)
    stop(node_proc)
    # Remove only the artifacts this test created.
    art_dir = ROOT / "studio_node" / "artifacts"
    for name in artifacts_created:
        if not name:
            continue
        target = (art_dir / name).resolve()
        if target.parent == art_dir.resolve() and target.exists():
            try:
                target.unlink()
            except OSError:
                pass
    shutil.rmtree(tmp, ignore_errors=True)

    failed = [r for r in RESULTS if not r[1]]
    print()
    if failed:
        print(f"{len(failed)} CHECK(S) FAILED: " + ", ".join(r[0] for r in failed))
        return 1
    suffix = f", {len(SKIPPED)} skipped: " + "; ".join(SKIPPED) if SKIPPED else ""
    print(f"ALL NSFW WORKFLOW CHECKS PASSED ({len(RESULTS)} checks{suffix})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
