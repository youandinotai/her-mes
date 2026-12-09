"""Start the Studio's local image backend on a checkpoint that is ALREADY on disk.

The Studio's image backend is a separate process from the Studio API. The API
can be healthy while the backend is down, and every render then fails with a
connection error. This script starts the backend and waits until it is ready.

It never downloads a checkpoint. If no checkpoint is already present, it exits
with an error instead of pulling gigabytes.

The Studio app's port moves when Pinokio restarts it, so the port is
DISCOVERED here rather than hardcoded - the same lesson as _studio_base() in
the MCP server.
"""
import json
import re
import sys
import time
import urllib.request

CADDY_ADMIN = "http://127.0.0.1:2019/config/"


def _http(url, method="GET", body=None, timeout=30):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except Exception as exc:
        return 0, str(exc)


def studio_base():
    """The Studio API base URL, discovered from the ports Pinokio publishes."""
    status, body = _http(CADDY_ADMIN, timeout=8)
    ports = []
    if status == 200:
        for m in re.finditer(r'"dial"\s*:\s*"[^"]*?:(\d+)"', body):
            port = int(m.group(1))
            if port not in ports:
                ports.append(port)
    for port in ports:
        status, body = _http("http://127.0.0.1:%d/api/health" % port, timeout=6)
        if status != 200 or not body.startswith("{"):
            continue
        try:
            doc = json.loads(body)
        except Exception:
            continue
        if "uncensored-local-studio" in str(doc.get("root") or ""):
            return "http://127.0.0.1:%d" % port
    return None


def main():
    base = studio_base()
    if not base:
        print("FAIL: the Studio app is not answering on any published port.")
        print("      Start it from Pinokio (C:/pinokio/api/uncensored-local-studio).")
        return 2
    print("studio base: " + base)

    status, body = _http(base + "/api/models", timeout=30)
    if status != 200:
        print("FAIL: /api/models returned " + str(status))
        return 2
    try:
        doc = json.loads(body)
    except Exception as exc:
        print("FAIL: /api/models is not JSON: " + str(exc))
        return 2
    names = []
    for m in (doc.get("models") or []):
        name = m.get("filename") or m.get("name") or ""
        if name:
            names.append(name)
    if not names:
        print("FAIL: no checkpoint is present locally. Refusing to download one.")
        return 2
    print("local checkpoints: " + ", ".join(names[:6]))

    status, body = _http(base + "/api/restart-backend", "POST", {
        "model": names[0],
        "steps": 20,
        "cfgScale": 7,
        "sampler": "euler_a",
        "threads": 8,
        "use_gpu": True,
        "backend_type": "auto",
        "width": 512,
        "height": 512,
    }, timeout=90)
    print("restart-backend: HTTP " + str(status) + " " + body[:200])

    deadline = time.time() + 720
    ready = False
    last = ""
    while time.time() < deadline:
        status, body = _http(base + "/api/backend-status", timeout=20)
        if status == 200:
            try:
                doc = json.loads(body)
            except Exception:
                doc = {}
            snap = "ready=%s running=%s port=%s phase=%s" % (
                doc.get("ready"), doc.get("running"), doc.get("port"),
                (doc.get("loading") or {}).get("phase"))
            if snap != last:
                print("  " + snap)
                last = snap
            if doc.get("ready"):
                ready = True
                break
        time.sleep(8)

    status, body = _http(base + "/api/backend-status", timeout=20)
    print("final: " + body[:300])
    print("READY=" + str(ready))
    return 0 if ready else 1


if __name__ == "__main__":
    sys.exit(main())
